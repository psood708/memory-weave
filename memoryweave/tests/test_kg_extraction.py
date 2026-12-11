import pytest

from memoryweave.agents.kg_agent import KGAgent
from memoryweave.memory.kg_backend import FileKGBackend
from memoryweave.memory.kg_store import KnowledgeGraphStore


@pytest.fixture
def agent(tmp_path):
    backend = FileKGBackend(str(tmp_path))
    store = KnowledgeGraphStore(backend=backend, user_id="test_user")
    return KGAgent(store=store)


def test_fused_extract_returns_entities(agent, require_ollama):
    # the app extracts from the user's words only
    result = agent.fused_extract("My name is Parth and I'm building MemoryWeave using LangGraph.")
    users = [e for e in result.entities if e.name == "User"]
    # the speaker is saved as "User", with their name in the description
    assert users and "parth" in users[0].description.lower(), result.entities


def test_fused_extract_returns_relationships(agent, require_ollama):
    turn = (
        "User: I'm building MemoryWeave and it uses LangGraph.\n"
        "Assistant: Got it!"
    )
    result = agent.fused_extract(turn)
    assert len(result.relationships) > 0


def test_fused_extract_fails_gracefully_on_empty(agent):
    result = agent.fused_extract("")
    assert result.entities == []
    assert result.relationships == []


def test_update_graph_sync_populates_graph(agent, require_ollama):
    turn = (
        "User: I prefer writing terse code without comments.\n"
        "Assistant: Noted!"
    )
    fused = agent.fused_extract(turn)
    entity_names = agent.update_graph_sync(fused, episode_id="ep-1")
    assert agent.store.node_count > 0
    assert isinstance(entity_names, list)


def test_retrieve_context_returns_string(agent):
    fused = agent.fused_extract(
        "User: Parth is building MemoryWeave.\nAssistant: OK"
    )
    agent.update_graph_sync(fused, episode_id="ep-2")
    ctx = agent.retrieve_context(["Parth"])
    assert isinstance(ctx, str)
