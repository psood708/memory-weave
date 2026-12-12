"""Regressions: chat must report failures, and memory must belong to the signed-in user."""
import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from memoryweave.api import app as app_module
from memoryweave.api import session as session_module
from memoryweave.auth.models import UserSession
from memoryweave.core.llm import get_extraction_llm, get_llm
from memoryweave.eval.events import TurnEvent
from memoryweave.eval.workers.token_metrics import TokenMetricsWorker

USER = UserSession(user_id="u1", email="a@b.com", name="A")


async def _stream(session) -> str:
    db = AsyncMock()
    db.fetchrow = AsyncMock(return_value=None)  # user never saved a model config
    with patch.object(app_module, "get_or_create_session", AsyncMock(return_value=session)) as goc:
        resp = await app_module.chat_stream(
            app_module.ChatRequest(session_id="s1", message="hi"), user_session=USER, db=db
        )
        body = "".join([chunk async for chunk in resp.body_iterator])
    assert goc.await_args.kwargs["user_id"] == "u1"
    return body


async def test_llm_failure_is_sent_to_the_client():
    graph = MagicMock()
    graph.invoke.side_effect = ConnectionError("ollama down")
    body = await _stream(SimpleNamespace(graph=graph, turn_count=0))
    assert "event: error" in body
    assert "event: done" not in body


async def test_memory_updated_is_sent_after_the_write_finishes():
    written = []

    async def write(*_, **__):
        await asyncio.sleep(0.05)
        written.append(True)

    graph = MagicMock()
    graph.invoke.return_value = {"response": "hello"}
    session = SimpleNamespace(graph=graph, turn_count=0, last_token_estimate=0, write_turn_async=write)
    body = await _stream(session)
    assert "event: memory_updated" in body
    assert written


async def test_session_keeps_user_id_without_a_saved_model_config():
    session_module._sessions.clear()
    with patch.object(session_module, "build_read_graph_with_state", AsyncMock(return_value=MagicMock())) as build:
        state = await session_module.get_or_create_session("s1", user_config=None, user_id="u1")
    session_module._sessions.clear()
    assert state.user_id == "u1"
    assert build.await_args.kwargs["user_id"] == "u1"


async def test_turn_metrics_record_the_session_owner():
    repo = AsyncMock()
    await TokenMetricsWorker(repo).process(TurnEvent(
        session_id="s1", user_id="u1", turn_number=1, question="q", answer="a",
        episode_texts=[], kg_texts=[], episode_embeddings=[], kg_embedding=[],
        system_tokens=1, naive_tokens=1, retrieval_latency_ms=0, total_latency_ms=1,
    ))
    assert repo.write_turn.await_args.args[0].user_id == "u1"


@pytest.mark.parametrize("factory", [get_llm, get_extraction_llm])
def test_ollama_thinking_is_disabled(factory):
    assert factory(provider="ollama").reasoning is False


async def test_clear_also_removes_the_redis_working_memory_snapshot():
    redis, db = AsyncMock(), AsyncMock()
    db.fetchrow = AsyncMock(return_value=None)
    with patch.object(app_module, "get_or_create_session", AsyncMock(return_value=MagicMock())), \
         patch("memoryweave.db.redis_client.get_redis", return_value=redis):
        await app_module.clear_memory(
            app_module.ClearRequest(session_id="s1", target="working"), user_session=USER, db=db
        )
    redis.delete.assert_awaited_once_with("working_mem:s1:u1")


def test_both_modes_share_the_short_answer_rules():
    from memoryweave.agents.graph import _ANSWER_RULES, _BASE_SYSTEM, _QUESTION_SYSTEM
    assert _BASE_SYSTEM.endswith(_ANSWER_RULES) and _QUESTION_SYSTEM.endswith(_ANSWER_RULES)
    assert "one short sentence" in _ANSWER_RULES
    for prompt in (_BASE_SYSTEM, _QUESTION_SYSTEM):
        assert "narrate" not in prompt and "trace every hop" not in prompt


async def test_forget_removes_one_fact_and_saves():
    store = MagicMock()
    store.forget_edge.return_value = True
    store.save = AsyncMock()
    db = AsyncMock()
    db.fetchrow = AsyncMock(return_value=None)
    with patch.object(app_module, "get_or_create_session", AsyncMock(return_value=SimpleNamespace(kg=SimpleNamespace(store=store)))):
        out = await app_module.forget_fact(app_module.ForgetRequest(session_id="s1", source="User", target="Brightpath"), user_session=USER, db=db)
    store.forget_edge.assert_called_once_with("User", "Brightpath")
    store.save.assert_awaited_once()
    assert out == {"forgotten": ["User", "Brightpath"]}


async def test_forget_refuses_someone_elses_session():
    db = AsyncMock()
    db.fetchrow = AsyncMock(return_value={"user_id": "someone-else"})
    with pytest.raises(app_module.HTTPException) as err:
        await app_module.forget_fact(app_module.ForgetRequest(session_id="s1", source="A", target="B"), user_session=USER, db=db)
    assert err.value.status_code == 403
