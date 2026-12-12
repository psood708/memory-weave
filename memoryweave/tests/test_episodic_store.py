import math
import uuid
from datetime import datetime, timezone

import pytest

from memoryweave.memory.episodic_store import Episode, EpisodicStore


@pytest.fixture
def store(tmp_path):
    return EpisodicStore(collection_name=f"test_{uuid.uuid4().hex}", persist_dir=str(tmp_path))


def make_episode(store: EpisodicStore, content: str, score: float = 0.8, turn: int = 1, session_id: str = "test-session") -> Episode:
    return Episode(
        id=EpisodicStore.new_id(),
        content=content,
        importance_score=score,
        timestamp=datetime.now(timezone.utc),
        session_id=session_id,
        turn_number=turn,
    )


def test_write_and_retrieve(store):
    ep = make_episode(store, "User discussed the ML pipeline architecture", session_id=store.session_id)
    store.write(ep)
    results = store.retrieve("ML pipeline", top_k=3)
    assert len(results) == 1
    assert "ML pipeline" in results[0].content


def test_decay_reduces_score(store):
    ep = make_episode(store, "Important meeting notes", score=0.9, turn=1, session_id=store.session_id)
    store.write(ep)
    store.apply_decay(current_turn=20, decay_lambda=0.05)
    results = store.retrieve("meeting notes", top_k=3)
    if results:
        expected = 0.9 * math.exp(-0.05 * 19)
        assert abs(results[0].importance_score - expected) < 0.01


def test_decay_prunes_low_score(store):
    ep = make_episode(store, "Trivial remark", score=0.1, turn=1, session_id=store.session_id)
    store.write(ep)
    store.apply_decay(current_turn=50, decay_lambda=0.05)
    assert store.count() == 0


def test_entity_link_update(store):
    ep = make_episode(store, "Alice joined the project", session_id=store.session_id)
    store.write(ep)
    store.update_entity_links(ep.id, ["entity-alice", "entity-project"])
    results = store.retrieve("Alice project", top_k=3)
    assert "entity-alice" in results[0].entity_ids


def test_token_budget_context(store):
    from memoryweave.core.context_budget import build_context_block
    block = build_context_block(
        working="recent turns",
        episodes="a" * 10000,
        kg="",
        token_budget=100,
    )
    total_chars = len(block.working_memory) + len(block.episodes) + len(block.kg_context)
    assert total_chars <= 100 * 4 + len("recent turns")


def test_decay_prunes_using_settings_min_importance(tmp_path, monkeypatch):
    """apply_decay must respect settings.episodic_min_importance, not hard-code 0.05."""
    from memoryweave.core import config
    monkeypatch.setattr(config.settings, "episodic_min_importance", 0.5)
    store = EpisodicStore(collection_name=f"test_{uuid.uuid4().hex}", persist_dir=str(tmp_path))
    ep = make_episode(store, "Some content", score=0.6, turn=1)
    store.write(ep)
    # 0.6 * e^(-0.1 * 3) ≈ 0.44, which is below 0.5 but above old 0.05
    store.apply_decay(current_turn=4, decay_lambda=0.1)
    assert store.count() == 0, "episode should be pruned when decayed below min_importance"


def test_turn_counter_bootstraps_from_persisted_episodes(tmp_path):
    """A new EpisodicStore pointed at existing data must init its counter from stored turn numbers."""
    coll_name = f"test_{uuid.uuid4().hex}"
    store1 = EpisodicStore(collection_name=coll_name, persist_dir=str(tmp_path))
    ep = make_episode(store1, "Some content", score=0.8, turn=7, session_id=coll_name)
    store1.write(ep)

    store2 = EpisodicStore(collection_name=coll_name, persist_dir=str(tmp_path))
    assert store2.turn_count >= 7, "turn counter must bootstrap from max stored turn_number"


def _ep(content: str, minutes_ago: int, score: float = 0.5) -> Episode:
    from datetime import timedelta
    return Episode(id=EpisodicStore.new_id(), content=content, importance_score=score,
                   timestamp=datetime.now(timezone.utc) - timedelta(minutes=minutes_ago),
                   session_id="s", turn_number=1)


def test_context_shows_only_user_words_newest_first(store):
    from memoryweave.agents.episodic_memory import EpisodicMemoryAgent
    agent = EpisodicMemoryAgent(session_id="s", store=store)
    out = agent.format_for_context([
        _ep("User: I left Orbit\nAssistant: I don't know Daniel", minutes_ago=10, score=0.9),
        _ep("User: Atlas moved to March 10\nAssistant: Got it.", minutes_ago=1, score=0.4),
    ])
    assert out == "Most recent first:\n- Atlas moved to March 10\n- I left Orbit"


def test_document_chunk_is_shown_whole(store):
    from memoryweave.agents.episodic_memory import EpisodicMemoryAgent
    agent = EpisodicMemoryAgent(session_id="s", store=store)
    assert agent.format_for_context([_ep("Meeting notes\nAssistant: Bob", 1)]) == \
        "Most recent first:\n- Meeting notes\nAssistant: Bob"
