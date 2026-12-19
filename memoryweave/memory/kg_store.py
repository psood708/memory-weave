import heapq
import math
from datetime import datetime, timezone

import networkx as nx

from memoryweave.memory.kg_backend import KGBackend


class KnowledgeGraphStore:
    """NetworkX DiGraph with weighted traversal, Hebbian updates, and pluggable async persistence."""

    def __init__(self, backend: KGBackend, user_id: str = ""):
        self._backend = backend
        self._user_id = user_id
        self._graph: nx.DiGraph = nx.DiGraph()
        self._call_count: int = 0
        self._node_embeddings: dict[str, list[float]] = {}
        self._embedder = None  # lazy init — model loads on first semantic search

    # ── Embedding helpers ─────────────────────────────────────────────────────

    def _get_embedder(self):
        if self._embedder is None:
            from fastembed import TextEmbedding
            self._embedder = TextEmbedding("BAAI/bge-small-en-v1.5")
        return self._embedder

    def _embed(self, text: str) -> list[float]:
        return list(next(self._get_embedder().embed([text])))

    def _node_text(self, name: str, attrs: dict) -> str:
        desc = attrs.get("description", "")
        return f"{name}: {desc}" if desc else name

    def _rebuild_embeddings(self) -> None:
        """Batch-embed all nodes in the graph. Called after load()."""
        nodes = list(self._graph.nodes(data=True))
        if not nodes:
            return
        texts = [self._node_text(name, attrs) for name, attrs in nodes]
        embedder = self._get_embedder()
        vecs = list(embedder.embed(texts))
        self._node_embeddings = {name: list(vec) for (name, _), vec in zip(nodes, vecs)}

    def _backfill_validity(self) -> None:
        """Set validity defaults on edges loaded from pre-v2 serialized graphs."""
        for _, _, data in self._graph.edges(data=True):
            data.setdefault("valid_from", datetime.now(timezone.utc).isoformat())
            data.setdefault("valid_until", None)
            data.setdefault("is_active", 1)
            data.setdefault("superseded_by", None)

    def semantic_seed_search(self, query: str, top_k: int = 4, threshold: float = 0.25) -> list[str]:
        """Return top-k node names by cosine similarity to query. Falls back to [] on empty graph."""
        if not self._node_embeddings and self._graph.number_of_nodes() > 0:
            self._rebuild_embeddings()
        if not self._node_embeddings:
            return []
        q_vec = self._embed(query)
        mag_q = math.sqrt(sum(a * a for a in q_vec))
        scores: dict[str, float] = {}
        for name, vec in self._node_embeddings.items():
            dot = sum(a * b for a, b in zip(q_vec, vec))
            mag_v = math.sqrt(sum(a * a for a in vec))
            scores[name] = dot / (mag_q * mag_v + 1e-9)
        ranked = sorted(scores, key=lambda k: scores[k], reverse=True)
        return [n for n in ranked[:top_k] if scores[n] >= threshold]

    # ── Persistence ───────────────────────────────────────────────────────────

    async def load(self) -> None:
        data = await self._backend.load(self._user_id)
        if data:
            self._graph = nx.node_link_graph(data, directed=True, multigraph=False)
            self._backfill_validity()
            self._rebuild_embeddings()
        else:
            self._graph = nx.DiGraph()

    async def save(self) -> None:
        data = nx.node_link_data(self._graph)
        await self._backend.save(self._user_id, data)

    async def clear(self) -> None:
        self._graph = nx.DiGraph()
        await self._backend.save(self._user_id, nx.node_link_data(self._graph))

    # ── Write ops ────────────────────────────────────────────────────────────

    def upsert_node(self, name: str, type_: str, description: str) -> None:
        if self._graph.has_node(name):
            old = self._graph.nodes[name].get("description", "")
            if name == "User" and old:
                # the user's name and role live here: add to them, never replace them
                description = old if description in old else f"{old}; {description}"[:300]
            if description:
                self._graph.nodes[name]["description"] = description
        else:
            self._graph.add_node(name, type=type_, description=description)
        # keep embedding cache in sync — only if embedder already loaded
        if self._embedder is not None:
            attrs = {"type": type_, "description": description}
            self._node_embeddings[name] = self._embed(self._node_text(name, attrs))

    def upsert_edge(self, source: str, target: str, rel_type: str, weight: float = 1.0) -> None:
        if self._graph.has_edge(source, target):
            data = self._graph[source][target]
            # one edge per pair: let "used to"/"back at" facts and retired facts take the new relation
            if rel_type != data.get("rel_type") and (
                rel_type.startswith("previously_") or data.get("rel_type", "").startswith("previously_")
            ) or not data.get("is_active", 1):
                data.update(rel_type=rel_type, is_active=1, valid_until=None, superseded_by=None)
            return
        self._graph.add_edge(
            source, target,
            rel_type=rel_type,
            weight=weight,
            valid_from=datetime.now(timezone.utc).isoformat(),
            valid_until=None,
            is_active=1,
            superseded_by=None,
        )

    def forget_edge(self, source: str, target: str) -> bool:
        """Delete one fact (edge), and any name it leaves with no facts at all."""
        if not self._graph.has_edge(source, target):
            return False
        self._graph.remove_edge(source, target)
        for name in {source, target}:
            if self._graph.degree(name) == 0:
                self._graph.remove_node(name)
        return True

    def _soft_supersede(
        self,
        old_src: str,
        old_tgt: str,
        new_src: str,
        new_tgt: str,
        now: datetime | None = None,
    ) -> None:
        if not self._graph.has_edge(old_src, old_tgt):
            return
        data = self._graph[old_src][old_tgt]
        if not data.get("is_active", 1):
            return
        if now is None:
            now = datetime.now(timezone.utc)
        data["valid_until"] = now.isoformat()
        data["is_active"] = 0
        data["superseded_by"] = f"{new_src}->{new_tgt}"

    # ── Read ops ─────────────────────────────────────────────────────────────

    def traverse(
        self,
        seed_names: list[str],
        max_hops: int = 2,
        node_budget: int = 10,
    ) -> list[tuple[str, dict]]:
        """Priority-queue BFS from seed nodes, weighted by edge weight. Reinforces traversed edges."""
        seed_names = [n for n in seed_names if self._graph.has_node(n)]
        if not seed_names:
            return []

        heap: list[tuple[float, int, int, str, str]] = []
        visited: set[str] = set(seed_names)
        # Seeds always included so their own descriptions appear in context
        results: list[tuple[str, dict]] = [(s, dict(self._graph.nodes[s])) for s in seed_names]
        traversed_edges: list[tuple[str, str]] = []
        _ctr = 0

        for seed in seed_names:
            for _, nbr, data in self._graph.out_edges(seed, data=True):
                if not data.get("is_active", 1):
                    continue
                heapq.heappush(heap, (-data["weight"], _ctr, 0, seed, nbr))
                _ctr += 1
            # Bidirectional: in-edges surface nodes that point TO the seed
            for src, _, data in self._graph.in_edges(seed, data=True):
                if not data.get("is_active", 1):
                    continue
                if src not in visited:
                    heapq.heappush(heap, (-data.get("weight", 1.0), _ctr, 0, seed, src))
                    _ctr += 1

        while heap and len(results) < node_budget:
            neg_w, _, depth, parent, node = heapq.heappop(heap)
            if node in visited:
                continue
            visited.add(node)
            results.append((node, dict(self._graph.nodes[node])))
            traversed_edges.append((parent, node))

            if depth + 1 < max_hops:
                for _, nbr, data in self._graph.out_edges(node, data=True):
                    if not data.get("is_active", 1):
                        continue
                    if nbr not in visited:
                        heapq.heappush(heap, (-data["weight"], _ctr, depth + 1, node, nbr))
                        _ctr += 1
                for src, _, data in self._graph.in_edges(node, data=True):
                    if not data.get("is_active", 1):
                        continue
                    if src not in visited:
                        heapq.heappush(heap, (-data.get("weight", 1.0), _ctr, depth + 1, node, src))
                        _ctr += 1

        self._reinforce(traversed_edges)
        return results

    def format_context(self, nodes: list[tuple[str, dict]]) -> str:
        """
        SubgraphRAG-style linearized format: entity descriptions + clean relationship triples.
        No raw weights or graph internals — safe to inject directly into the LLM prompt.
        """
        if not nodes:
            return ""

        node_names = {name for name, _ in nodes}

        # Section 1: entity descriptions in prose
        entity_lines = []
        for name, attrs in nodes:
            t = attrs.get("type", "")
            d = attrs.get("description", "")
            label = f"{name} ({t})" if t else name
            entity_lines.append(f"- {label}: {d}" if d else f"- {label}")

        # Section 2: relationships as (subject, predicate, object) triples.
        # Include ALL edges from/to retrieved nodes, not just intra-subgraph ones,
        # so cross-boundary relationships are never silently dropped.
        seen: set[tuple[str, str]] = set()
        triple_lines = []
        for name, _ in nodes:
            for _, nbr, data in self._graph.out_edges(name, data=True):
                if not data.get("is_active", 1):
                    continue
                if (name, nbr) not in seen:
                    seen.add((name, nbr))
                    rel = data.get("rel_type", "related_to").replace("_", " ")
                    triple_lines.append(f"  ({name}, {rel}, {nbr})")
            for src, _, data in self._graph.in_edges(name, data=True):
                if not data.get("is_active", 1):
                    continue
                if (src, name) not in seen:
                    seen.add((src, name))
                    rel = data.get("rel_type", "related_to").replace("_", " ")
                    triple_lines.append(f"  ({src}, {rel}, {name})")

        parts = ["Entities:"] + entity_lines
        if triple_lines:
            parts += ["\nRelationships:"] + triple_lines
        return "\n".join(parts)

    def find_link(self, a: str, b: str, max_links: int = 4) -> list[tuple[str, str, str]]:
        """Shortest chain of active facts between a and b, followed in either direction."""
        undirected = nx.Graph()
        for u, v, d in self._graph.edges(data=True):
            if d.get("is_active", 1):
                undirected.add_edge(u, v, fact=(u, d.get("rel_type", "related_to"), v))
        try:
            path = nx.shortest_path(undirected, a, b)
        except (nx.NetworkXNoPath, nx.NodeNotFound):
            return []
        if len(path) - 1 > max_links:
            return []
        return [undirected[x][y]["fact"] for x, y in zip(path, path[1:])]

    def traverse_ppr(
        self,
        seed_names: list[str],
        max_nodes: int = 12,
        damping: float = 0.5,
    ) -> list[tuple[str, dict]]:
        """
        Personalized PageRank traversal — HippoRAG (Gutierrez et al., 2024).
        Explores all seed neighbourhoods jointly so multi-entity queries surface
        connecting nodes that BFS misses. Hebbian edge weights drive transition probs.
        Falls back to BFS for single-seed queries (PPR degenerates there).
        """
        # TODO(temporal): nx.pagerank sees inactive edges — superseded nodes can score
        # higher than expected in multi-seed queries. Filter when FalkorDB replaces NetworkX.
        seeds = [n for n in seed_names if self._graph.has_node(n)]
        if not seeds:
            return []
        if len(seeds) == 1:
            return self.traverse(seeds, max_hops=2, node_budget=max_nodes)

        # IDF-style specificity: nodes with fewer edges get higher seed weight
        # (HippoRAG insight: rare/specific nodes are better anchors)
        raw_weights = {s: 1.0 / max(self._graph.degree(s), 1) for s in seeds}
        total = sum(raw_weights.values())
        personalization = {s: w / total for s, w in raw_weights.items()}

        try:
            scores = nx.pagerank(
                self._graph,
                alpha=damping,
                personalization=personalization,
                weight="weight",
                max_iter=100,
            )
        except nx.PowerIterationFailedConvergence:
            return self.traverse(seeds, max_hops=2, node_budget=max_nodes)

        seed_set = set(seeds)
        ranked = sorted(
            [(n, s) for n, s in scores.items() if n not in seed_set],
            key=lambda x: x[1],
            reverse=True,
        )[:max_nodes - len(seeds)]

        result = [(s, dict(self._graph.nodes[s])) for s in seeds]
        result += [(n, dict(self._graph.nodes[n])) for n, _ in ranked]

        if ranked:
            self._reinforce([(seeds[0], ranked[0][0])])
        return result

    # ── Maintenance ───────────────────────────────────────────────────────────

    def _reinforce(self, edges: list[tuple[str, str]]) -> None:
        from memoryweave.core.config import settings
        for src, tgt in edges:
            if self._graph.has_edge(src, tgt):
                self._graph[src][tgt]["weight"] *= settings.kg_reinforcement_factor

    def decay_all(self) -> None:
        from memoryweave.core.config import settings
        for _, _, data in self._graph.edges(data=True):
            data["weight"] *= settings.kg_decay_factor

    def prune(self) -> None:
        from memoryweave.core.config import settings
        weak = [
            (u, v) for u, v, d in self._graph.edges(data=True)
            if d["weight"] < settings.kg_min_edge_weight
        ]
        self._graph.remove_edges_from(weak)
        orphans = [n for n in list(self._graph.nodes) if self._graph.degree(n) == 0]
        self._graph.remove_nodes_from(orphans)

    def _maybe_maintain(self) -> None:
        from memoryweave.core.config import settings
        self._call_count += 1
        if self._call_count % settings.kg_decay_interval == 0:
            self.decay_all()
            self.prune()

    # ── Properties ────────────────────────────────────────────────────────────

    @property
    def node_count(self) -> int:
        return self._graph.number_of_nodes()

    @property
    def edge_count(self) -> int:
        return self._graph.number_of_edges()
