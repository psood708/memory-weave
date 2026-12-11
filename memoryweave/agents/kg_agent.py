import json
import re

from langchain_core.messages import HumanMessage
from pydantic import BaseModel, field_validator

from memoryweave.core.config import settings
from memoryweave.core.llm import extract_text, get_extraction_llm
from memoryweave.memory.kg_store import KnowledgeGraphStore


_QUERY_NER_PROMPT = """\
Extract named entities from this question that might exist in a personal memory system.
Look for: people, companies, projects, tools, events, skills, preferences.

Question: {query}

Return ONLY a JSON list of strings: ["entity1", "entity2"]
If nothing found, return: []"""


def _parse_llm_json(raw: str) -> dict:
    """Strip Qwen3 <think> blocks and extract the JSON object from LLM output."""
    text = re.sub(r'<think>.*?</think>', '', raw, flags=re.DOTALL).strip()
    match = re.search(r'\{.*\}', text, re.DOTALL)
    candidate = match.group(0) if match else text
    try:
        return json.loads(candidate)
    except json.JSONDecodeError:
        from json_repair import repair_json
        return json.loads(repair_json(candidate))


_FUSED_PROMPT = """\
Analyze this conversation turn for memory storage.

Turn:
{text}

Return ONLY valid JSON:
{{
  "importance_score": <float 0.0-1.0>,
  "entities": [
    {{"name": "string", "type": "Person|Project|Preference|Fact|Organization|Event", "description": "string"}}
  ],
  "relationships": [
    {{"source": "entity name", "target": "entity name", "rel_type": "string", "weight": 1.0}}
  ]
}}

importance_score rules:
- High (0.7-1.0): specific facts, decisions, names, preferences, project details, commitments
- Low (0.0-0.3): pleasantries, filler, vague statements, repeated context

entity/relationship rules:
- Only types: Person, Project, Preference, Fact, Organization, Event
- Event: use for meetings, deadlines, launches, demos, decisions, milestones, or any time-bound occurrence
- rel_type: works_at, works_on, lives_in, prefers, knows, part_of, uses, has, related_to, scheduled_for, decided_at, attended, previously_worked_at, previously_lived_in
- source and target must be names from the entities list above
- If no entities found, use empty lists
- If the turn only asks a question, return empty lists and importance_score 0.
- List only entities mentioned in this turn. Keep each description under 15 words.
- Reuse the exact name of a known entity when the turn refers to it.

Examples of relationships (source, rel_type, target):
- "I am Kim, a nurse at Acme" -> (User, works_at, Acme). The speaker is always "User", never "Kim"; put the name in the description of User.
- "I left Acme and joined Zeta" -> (User, previously_worked_at, Acme), (User, works_at, Zeta)
- "My brother Omar used to live in Rome" -> (User, has_brother, Omar), (Omar, previously_lived_in, Rome)
- "I like jazz" -> (User, prefers, jazz)
- Known entity "Project Nova": "Nova is due May 3" -> (Project Nova, scheduled_for, May 3)
- "Nova has moved to June 9" -> (Project Nova, scheduled_for, June 9)

Known entities:
{known}

Return ONLY the JSON object."""


_STOPWORDS: frozenset[str] = frozenset({
    "what", "does", "this", "that", "they", "them", "from", "with", "when",
    "where", "which", "have", "been", "will", "were", "their", "some", "tell",
    "know", "about", "like", "work", "used", "more", "than", "also", "just",
    "your", "make", "much", "most", "into", "then", "here", "there", "give",
    "show", "find", "help", "said", "each", "time", "very", "many", "name",
    "such", "only", "even", "those", "other", "same", "using", "list", "kind",
    "type", "sort", "thing", "things", "something", "anything", "nothing",
})

_SINGLE_VALUED_RELS: frozenset[str] = frozenset({
    "works_at", "employed_by", "lives_in", "resides_in", "located_in",
    "born_in", "married_to", "role_at", "graduated_from", "reports_to",
    "managed_by", "scheduled_for",
})

_TYPE_COERCE: dict[str, str] = {
    "Technology": "Fact",
    "Tool": "Fact",
    "Model": "Fact",
    "Service": "Organization",
    "Component": "Fact",
    "Library": "Fact",
    "Framework": "Fact",
    "Database": "Fact",
    "Platform": "Organization",
    "Concept": "Fact",
    "Language": "Fact",
    "Method": "Fact",
}

_ALLOWED_TYPES = {"Person", "Project", "Preference", "Fact", "Organization", "Event"}


class Entity(BaseModel):
    name: str
    type: str
    description: str = ""

    @field_validator("type", mode="before")
    @classmethod
    def coerce_type(cls, v: str) -> str:
        if v in _ALLOWED_TYPES:
            return v
        return _TYPE_COERCE.get(v, "Fact")


class Relationship(BaseModel):
    source: str
    target: str
    rel_type: str
    weight: float = 1.0


class ExtractionResult(BaseModel):
    entities: list[Entity]
    relationships: list[Relationship]


class FusedResult(BaseModel):
    importance_score: float
    entities: list[Entity]
    relationships: list[Relationship]


_SPEAKER_NAME = re.compile(r"\b(?i:my name is|i am|i'm|call me)\s+([A-Z][\w-]*)(?![\w'’-])")


def _tidy_names(result: FusedResult, text: str) -> FusedResult:
    """The speaker -> "User"; "Project Atlas" (a Project) -> "Atlas"; an entity named just "Preference" -> its description."""
    m = _SPEAKER_NAME.search(text)
    # if the model already used "User", any other person is someone else
    speaker = m.group(1) if m and not any(e.name == "User" for e in result.entities) else None
    renamed = {}
    for e in result.entities:
        name = re.sub(rf"^{re.escape(e.type)}\b[\s:-]*", "", e.name, flags=re.I).strip() or e.description or e.name
        if e.type == "Person" and speaker and name.split()[0] == speaker:  # the model often saves "I am Parth" as "Parth"
            name, e.description = "User", f"{e.name}, {e.description}".rstrip(", ")
        renamed[e.name], e.name = name, name
    for r in result.relationships:
        r.source, r.target = renamed.get(r.source, r.source), renamed.get(r.target, r.target)
    return result


class KGAgent:
    """Extracts entities from conversation turns and manages KG read/write paths."""

    def __init__(self, store: KnowledgeGraphStore | None = None, provider: str | None = None, user_config=None, user_id: str = ""):
        if store is None:
            # Fallback for CLI/demo paths — file-based, starts with empty in-memory graph
            from pathlib import Path
            from memoryweave.memory.kg_backend import FileKGBackend
            backend = FileKGBackend(str(Path(settings.kg_store_path).parent))
            store = KnowledgeGraphStore(backend=backend, user_id=user_id)
        self._store = store
        self._extraction_llm = get_extraction_llm(provider=provider, user_config=user_config)

    def _find_conflicts(self, rel: Relationship) -> list[tuple[str, str]]:
        """Return all (src, tgt) active edges that this rel would supersede.

        Only fires for single-valued relationship types. Skips edges already
        pointing at the new target (same-fact re-insertion stays idempotent).
        """
        if rel.rel_type not in _SINGLE_VALUED_RELS:
            return []
        return [
            (rel.source, tgt)
            for _, tgt, data in self._store._graph.out_edges(rel.source, data=True)
            if (
                data.get("rel_type") == rel.rel_type
                and data.get("is_active", 1)
                and tgt != rel.target
            )
        ]

    def fused_extract(self, text: str) -> FusedResult:
        """Single LLM call: returns importance score + entities + relationships."""
        if not text.strip():
            return FusedResult(importance_score=0.0, entities=[], relationships=[])
        # shortcut: only the newest 40 entities are listed, raise it once prompts can be longer than num_ctx 4096
        nodes = list(self._store._graph.nodes(data=True))[-40:]
        known = "\n".join(f"- {n}: {a.get('description', '')}" for n, a in nodes) or "(none)"
        try:
            response = self._extraction_llm.invoke(
                [HumanMessage(content=_FUSED_PROMPT.format(text=text, known=known))]
            )
            raw = extract_text(response.content)
            data = _parse_llm_json(raw)
            # one half-formed link must not cost the whole message
            data["relationships"] = [
                r for r in data.get("relationships") or []
                if isinstance(r, dict) and all(r.get(k) for k in ("source", "target", "rel_type"))
            ]
            return _tidy_names(FusedResult.model_validate(data), text)
        except Exception as e:
            print(f"[kg_agent] fused_extract failed: {e!r}")
            return FusedResult(importance_score=0.0, entities=[], relationships=[])

    def find_seed_nodes(self, text: str) -> list[str]:
        """
        Three-tier seed finding (ToG + HippoRAG):
        1. Exact substring match — zero cost, catches direct name mentions
        2. LLM NER extraction — catches partial names and concept mentions
        3. Semantic embedding fallback — catches vague/thematic queries
        """
        graph_nodes = list(self._store._graph.nodes)
        text_lower = text.lower()

        # Tier 1a: exact match — full node name is substring of query
        exact = [n for n in graph_nodes if n.lower() in text_lower]
        if exact:
            return exact

        # Tier 1b: token match — significant query words (≥4 chars, non-stopword) in node names
        query_words = {w for w in re.findall(r'\b[a-z]{4,}\b', text_lower) if w not in _STOPWORDS}
        token_hits = [n for n in graph_nodes if any(w in n.lower() for w in query_words)]
        if token_hits:
            return token_hits

        # Tier 2: LLM-extracted entities → match against graph
        try:
            raw = self._extraction_llm.invoke(
                [HumanMessage(content=_QUERY_NER_PROMPT.format(query=text))]
            )
            clean = re.sub(r'<think>.*?</think>', '', extract_text(raw.content), flags=re.DOTALL)
            arr_match = re.search(r'\[.*?\]', clean, re.DOTALL)
            if arr_match:
                ner_entities: list[str] = json.loads(arr_match.group(0))
                matched: list[str] = []
                for entity in ner_entities:
                    e_lower = entity.lower()
                    # full match first, then partial
                    direct = [n for n in graph_nodes if n.lower() == e_lower]
                    partial = [n for n in graph_nodes
                               if e_lower in n.lower() or n.lower() in e_lower]
                    matched.extend(direct or partial[:2])
                deduped = list(dict.fromkeys(matched))
                if deduped:
                    return deduped
        except Exception:
            pass

        # Tier 3: semantic embedding fallback
        return self._store.semantic_seed_search(text, top_k=4, threshold=0.25)

    def retrieve_context(self, entity_ids: list[str]) -> str:
        """
        Read path: PPR traversal for multi-seed queries (HippoRAG),
        BFS for single-seed. Returns SubgraphRAG-style formatted context.
        """
        if len(entity_ids) >= 2:
            nodes = self._store.traverse_ppr(entity_ids, max_nodes=12)
        else:
            nodes = self._store.traverse(entity_ids, max_hops=settings.kg_traversal_hops)
        self._store._maybe_maintain()
        context = self._store.format_context(nodes)
        # the model can't chain 3+ facts on its own, so hand it the chain
        # shortcut: links only the first two seeds, extend if questions about 3+ things need it
        link = self._store.find_link(entity_ids[0], entity_ids[1]) if len(entity_ids) >= 2 else []
        if link:
            lines = "\n".join(f"  ({s}, {r.replace('_', ' ')}, {t})" for s, r, t in link)
            context = f"Link between {entity_ids[0]} and {entity_ids[1]}:\n{lines}\n\n" + context
        return context

    def update_graph_sync(self, fused: FusedResult, episode_id: str) -> list[str]:
        """Update in-memory graph only — no persistence. For legacy sync paths (CLI/demo)."""
        for entity in fused.entities:
            self._store.upsert_node(entity.name, entity.type, entity.description)
        for rel in fused.relationships:
            for name in (rel.source, rel.target):
                if not self._store._graph.has_node(name):  # model linked it without listing it
                    self._store.upsert_node(name, "Fact", "")
            for old_src, old_tgt in self._find_conflicts(rel):
                self._store._soft_supersede(old_src, old_tgt, rel.source, rel.target)
            self._store.upsert_edge(rel.source, rel.target, rel.rel_type, rel.weight)
        return [e.name for e in fused.entities]

    async def update_graph(self, fused: FusedResult, episode_id: str) -> list[str]:
        """Update in-memory graph and persist asynchronously. For API use."""
        entity_names = self.update_graph_sync(fused, episode_id)
        await self._store.save()
        return entity_names

    @property
    def store(self) -> KnowledgeGraphStore:
        return self._store
