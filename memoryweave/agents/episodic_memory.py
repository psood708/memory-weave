from datetime import datetime, timezone

from langchain_core.messages import BaseMessage

from memoryweave.core.config import settings
from memoryweave.core.llm import extract_text
from memoryweave.memory.episodic_store import Episode, EpisodicStore


class EpisodicMemoryAgent:
    """Stores, retrieves, and decays episodic memories."""

    def __init__(self, session_id: str, store: EpisodicStore | None = None):
        self._session_id = session_id
        self._store = store or EpisodicStore(
            collection_name=session_id,
            persist_dir=settings.chroma_path,
        )

    def write(self, messages: list[BaseMessage], importance_score: float, entity_ids: list[str] | None = None) -> Episode | None:
        content = "\n".join(
            f"{'User' if m.type == 'human' else 'Assistant'}: {extract_text(m.content)}"
            for m in messages
        )
        turn = self._store.increment_turn()

        if importance_score < settings.episodic_importance_threshold:
            return None

        episode = Episode(
            id=EpisodicStore.new_id(),
            content=content,
            importance_score=importance_score,
            timestamp=datetime.now(timezone.utc),
            session_id=self._session_id,
            turn_number=turn,
            entity_ids=entity_ids or [],
        )
        self._store.write(episode)
        return episode

    def retrieve(self, query: str) -> list[Episode]:
        episodes = self._store.retrieve(query, top_k=settings.episodic_top_k)
        self._store._maybe_decay(settings.episodic_decay_lambda)
        return [ep for ep in episodes if ep.importance_score >= settings.episodic_min_importance]

    def write_document_chunk(self, content: str, importance_score: float) -> Episode | None:
        """Write a document chunk (non-conversational) as an episode."""
        turn = self._store.increment_turn()
        if importance_score < settings.episodic_importance_threshold:
            return None
        episode = Episode(
            id=EpisodicStore.new_id(),
            content=content,
            importance_score=importance_score,
            timestamp=datetime.now(timezone.utc),
            session_id=self._session_id,
            turn_number=turn,
            entity_ids=[],
        )
        self._store.write(episode)
        return episode

    def update_entity_links(self, episode_id: str, entity_ids: list[str]) -> None:
        self._store.update_entity_links(episode_id, entity_ids)

    def format_for_context(self, episodes: list[Episode]) -> str:
        if not episodes:
            return ""
        lines = []
        for ep in sorted(episodes, key=lambda e: e.timestamp, reverse=True):
            text = ep.content
            if text.startswith("User: "):  # a chat turn: the assistant's old reply is not a fact
                text = text[len("User: "):].split("\nAssistant: ")[0]
            lines.append(f"- {text}")
        return "Most recent first:\n" + "\n".join(lines)
