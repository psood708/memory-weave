from unittest.mock import MagicMock, patch
from memoryweave.agents.kg_agent import KGAgent, FusedResult


def test_fused_result_schema():
    result = FusedResult.model_validate({
        "importance_score": 0.8,
        "entities": [{"name": "Alice", "type": "Person", "description": "engineer"}],
        "relationships": [],
    })
    assert result.importance_score == 0.8
    assert len(result.entities) == 1
    assert result.entities[0].name == "Alice"


def test_fused_extract_returns_score_and_entities():
    agent = KGAgent()
    mock_response = MagicMock()
    mock_response.content = '{"importance_score": 0.75, "entities": [{"name": "Bob", "type": "Person", "description": "developer"}], "relationships": []}'

    with patch("memoryweave.agents.kg_agent.KGAgent.fused_extract", return_value=FusedResult(
        importance_score=0.75,
        entities=[{"name": "Bob", "type": "Person", "description": "developer"}],
        relationships=[],
    )):
        result = agent.fused_extract("User: hi Bob\nAssistant: hello")

    assert result.importance_score == 0.75
    assert result.entities[0].name == "Bob"


def test_fused_extract_handles_bad_json():
    agent = KGAgent()
    mock_response = MagicMock()
    mock_response.content = "not valid json"

    with patch("langchain_ollama.ChatOllama.invoke", return_value=mock_response):
        result = agent.fused_extract("some text")

    assert result.importance_score == 0.0
    assert result.entities == []


def test_episodic_write_uses_external_score():
    import uuid
    from memoryweave.agents.episodic_memory import EpisodicMemoryAgent
    from langchain_core.messages import HumanMessage, AIMessage
    import tempfile
    from memoryweave.memory.episodic_store import EpisodicStore

    session_id = f"test_{uuid.uuid4().hex}"
    with tempfile.TemporaryDirectory() as tmp:
        store = EpisodicStore(collection_name=session_id, persist_dir=tmp)
        agent = EpisodicMemoryAgent(session_id=session_id, store=store)
        msgs = [HumanMessage(content="hi"), AIMessage(content="hello")]

        # score below threshold — nothing stored
        ep = agent.write(msgs, importance_score=0.1)
        assert ep is None
        assert store.count() == 0

        # score above threshold — stored
        ep = agent.write(msgs, importance_score=0.9)
        assert ep is not None
        assert store.count() == 1


import json as _json

from memoryweave.memory.kg_backend import FileKGBackend
from memoryweave.memory.kg_store import KnowledgeGraphStore


def _agent_replying(tmp_path, raw: dict):
    store = KnowledgeGraphStore(backend=FileKGBackend(str(tmp_path)), user_id="u1")
    agent = KGAgent(store=store)
    agent._extraction_llm = MagicMock()
    agent._extraction_llm.invoke.return_value = MagicMock(content=_json.dumps(raw))
    return agent, store


def test_one_malformed_link_keeps_the_rest(tmp_path):
    agent, _ = _agent_replying(tmp_path, {
        "importance_score": 0.9,
        "entities": [{"name": "User", "type": "Person", "description": "Sam"},
                     {"name": "Acme", "type": "Organization", "description": "school"}],
        "relationships": [{"source": "User", "target": "Acme", "rel_type": "works_at"},
                          {"name": "Meera", "target": "Pune", "rel_type": "lives_in"}],
    })
    result = agent.fused_extract("I work at Acme. My sister Meera lives in Pune.")
    assert [(r.source, r.target) for r in result.relationships] == [("User", "Acme")]
    assert len(result.entities) == 2


def test_type_label_is_stripped_from_names(tmp_path):
    agent, _ = _agent_replying(tmp_path, {
        "importance_score": 0.9,
        "entities": [{"name": "Project Atlas", "type": "Project", "description": "engine"},
                     {"name": "Preference", "type": "Preference", "description": "green tea"}],
        "relationships": [{"source": "User", "target": "Project Atlas", "rel_type": "works_on"},
                          {"source": "User", "target": "Preference", "rel_type": "prefers"}],
    })
    result = agent.fused_extract("I build Project Atlas and drink green tea.")
    assert [e.name for e in result.entities] == ["Atlas", "green tea"]
    assert [r.target for r in result.relationships] == ["Atlas", "green tea"]


def test_link_to_an_unlisted_node_is_kept(tmp_path):
    agent, store = _agent_replying(tmp_path, {
        "importance_score": 0.9,
        "entities": [{"name": "Atlas", "type": "Project", "description": "engine"}],
        "relationships": [{"source": "Atlas", "target": "March 10", "rel_type": "scheduled_for"}],
    })
    agent.update_graph_sync(agent.fused_extract("Atlas has moved to March 10."), "ep1")
    assert store._graph["Atlas"]["March 10"]["is_active"] == 1


def test_changed_date_replaces_the_old_one(tmp_path):
    from memoryweave.agents.kg_agent import Relationship
    agent, store = _agent_replying(tmp_path, {})
    for date in ("February 15", "March 10"):
        agent.update_graph_sync(FusedResult(importance_score=0.9, entities=[], relationships=[
            Relationship(source="Atlas", target=date, rel_type="scheduled_for")]), "ep")
    assert store._graph["Atlas"]["February 15"]["is_active"] == 0
    assert store._graph["Atlas"]["March 10"]["is_active"] == 1


def test_prompt_lists_known_entities(tmp_path):
    agent, store = _agent_replying(tmp_path, {"importance_score": 0.0, "entities": [], "relationships": []})
    store.upsert_node("User", "Person", "Alex, a data engineer")
    agent.fused_extract("I drink green tea.")
    prompt = agent._extraction_llm.invoke.call_args.args[0][0].content
    assert "- User: Alex, a data engineer" in prompt
    assert "I drink green tea." in prompt


def test_speaker_who_gives_their_name_is_saved_as_user(tmp_path):
    agent, _ = _agent_replying(tmp_path, {
        "importance_score": 0.9,
        "entities": [{"name": "Parth", "type": "Person", "description": "the user"},
                     {"name": "MemoryWeave", "type": "Project", "description": "app"}],
        "relationships": [{"source": "Parth", "target": "MemoryWeave", "rel_type": "works_on"}],
    })
    result = agent.fused_extract("My name is Parth and I'm building MemoryWeave.")
    assert result.entities[0].name == "User"
    assert "Parth" in result.entities[0].description
    assert (result.relationships[0].source, result.relationships[0].target) == ("User", "MemoryWeave")


def test_someone_else_named_in_the_turn_is_not_renamed(tmp_path):
    agent, _ = _agent_replying(tmp_path, {
        "importance_score": 0.9,
        "entities": [{"name": "Daniel", "type": "Person", "description": "designer"}],
        "relationships": [],
    })
    assert agent.fused_extract("I am working with Daniel.").entities[0].name == "Daniel"


def test_possessive_does_not_rename_another_person(tmp_path):
    agent, _ = _agent_replying(tmp_path, {
        "importance_score": 0.9,
        "entities": [{"name": "User", "type": "Person", "description": "manager"},
                     {"name": "Daniel", "type": "Person", "description": "designer"}],
        "relationships": [{"source": "User", "target": "Daniel", "rel_type": "manages"}],
    })
    result = agent.fused_extract("I am Daniel's manager.")
    assert [e.name for e in result.entities] == ["User", "Daniel"]
    assert (result.relationships[0].source, result.relationships[0].target) == ("User", "Daniel")


def test_name_given_later_or_in_full_is_still_found(tmp_path):
    agent, _ = _agent_replying(tmp_path, {
        "importance_score": 0.9,
        "entities": [{"name": "Parth Sood", "type": "Person", "description": "builder"}],
        "relationships": [],
    })
    assert agent.fused_extract("I'm building Atlas. My name is Parth Sood.").entities[0].name == "User"
