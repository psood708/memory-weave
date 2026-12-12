import asyncio
import json
import logging
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone

logger = logging.getLogger(__name__)

import asyncpg
from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from langchain_core.messages import AIMessage, HumanMessage
from pydantic import BaseModel, Field

from memoryweave.auth.models import UserSession
from memoryweave.auth.session import verify_session
from memoryweave.db.database import get_db, new_uuid
from memoryweave.db.postgres import close_pool, get_pool, init_db, init_pool
from memoryweave.db.redis_client import close_redis, init_redis
from memoryweave.models.config_repo import ModelConfigRepo
from memoryweave.api.eval_routes import router as eval_router
from memoryweave.eval.bus import EvalEventBus
from memoryweave.eval.judges.heuristic_judge import HeuristicJudge
from memoryweave.eval.judges.ragas_judge import RagasJudge
from memoryweave.eval.repository.postgres_repo import PostgresMetricsRepository
from memoryweave.eval.workers.judge import LLMJudgeWorker
from memoryweave.eval.workers.retrieval_eval import RetrievalEvalWorker
from memoryweave.eval.workers.token_metrics import TokenMetricsWorker
from memoryweave.eval.workers.forgetting import ForgettingTracker

from memoryweave.api.models import (
    Budget,
    BudgetSegment,
    DoneEvent,
    DoneMeta,
    EdgeMemory,
    EntityMemory,
    EpisodeContext,
    EpisodeMemory,
    MemoryResponse,
    NodeContext,
    WorkingTurn,
)
from memoryweave.api.session import SessionState, clear_sessions, get_or_create_session
from memoryweave.api.file_routes import router as file_router
from memoryweave.api.model_routes import router as model_router
from memoryweave.core.config import settings
from memoryweave.core.llm import extract_text


# ── Eval pipeline singletons ──────────────────────────────────────────────────

eval_bus = EvalEventBus()
forgetting_tracker = ForgettingTracker()
judge_worker: LLMJudgeWorker = None          # initialized in lifespan
retrieval_eval_worker: RetrievalEvalWorker = None  # initialized in lifespan


# ── Lifespan context manager ──────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    global judge_worker, retrieval_eval_worker
    if "*" in settings.cors_origins:
        raise RuntimeError(
            "CORS_ORIGINS must not contain '*' — set it to the explicit frontend origin(s) in your environment."
        )
    if not settings.auth_secret:
        raise RuntimeError(
            "AUTH_SECRET is not set — generate one with: openssl rand -base64 32"
        )
    await init_pool()
    await init_redis()
    await init_db()

    pool = get_pool()
    repo = PostgresMetricsRepository(pool)
    token_worker = TokenMetricsWorker(repo)
    retrieval_eval_worker = RetrievalEvalWorker(pool)

    backend = settings.eval_judge_backend
    judge = RagasJudge() if backend == "ragas" else HeuristicJudge()
    judge_worker = LLMJudgeWorker(
        judge=judge, repo=repo,
        max_failures=settings.judge_circuit_breaker_failures,
        timeout_secs=settings.judge_circuit_breaker_timeout,
    )

    async def _eval_consumer():
        while True:
            try:
                event = await eval_bus.get()
                turn_id = await token_worker.process(event)
                if turn_id:
                    event.turn_metric_id = turn_id
                    await retrieval_eval_worker.process(turn_id, event)
                    if not event.is_question_mode:
                        await judge_worker.process(
                            turn_id, event.question,
                            event.episode_texts + event.kg_texts,
                            event.answer,
                        )
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("_eval_consumer: error processing event, continuing")

    consumer_task = asyncio.create_task(_eval_consumer())
    try:
        yield
    finally:
        consumer_task.cancel()
        await close_redis()
        await close_pool()


app = FastAPI(title="MemoryWeave API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(model_router)
app.include_router(eval_router)
app.include_router(file_router)


# ── Request models ────────────────────────────────────────────────────────────

class ChatRequest(BaseModel):
    session_id: str
    message: str = Field(..., max_length=4000)
    provider: str = "ollama"
    mode: str = "memory"  # "memory" | "question"


# ── SSE helpers ───────────────────────────────────────────────────────────────

def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


# ── POST /api/chat/stream ─────────────────────────────────────────────────────

@app.post("/api/chat/stream")
async def chat_stream(
    req: ChatRequest,
    user_session: UserSession = Depends(verify_session),
    db: asyncpg.Connection = Depends(get_db),
):
    """Stream agent steps and LLM tokens as Server-Sent Events."""
    user_config = await ModelConfigRepo(db).load(user_session.user_id)

    async def generate():
        session: SessionState = await get_or_create_session(req.session_id, req.provider, user_config=user_config, user_id=user_session.user_id)
        t_start = time.perf_counter()

        invoke_task = asyncio.create_task(
            asyncio.to_thread(
                session.graph.invoke,
                {"user_input": req.message, "query_mode": req.mode},
                {
                    "run_name": "memoryweave_turn",
                    "tags": [req.mode, req.provider],
                    "metadata": {
                        "session_id": req.session_id,
                        "user_id": user_session.user_id,
                        "turn": session.turn_count,
                    },
                },
            )
        )

        for step in ("ep", "kg", "mrg"):
            yield _sse("agent_step", {"step": step, "status": "active"})
            await asyncio.sleep(0.15)
            yield _sse("agent_step", {"step": step, "status": "done"})

        state_result: dict = await invoke_task

        yield _sse("agent_step", {"step": "cnv", "status": "active"})

        response_text: str = state_result.get("response", "")
        words = response_text.split(" ")
        for i, word in enumerate(words):
            chunk = word if i == 0 else f" {word}"
            yield _sse("token", {"text": chunk})
            await asyncio.sleep(0.02)

        token_estimate: int = state_result.get("token_estimate", 0)
        session.last_token_estimate = token_estimate
        session.turn_count += 1

        latency = round(time.perf_counter() - t_start, 2)

        retrieved_episodes = state_result.get("episodes", [])
        episodes_count = len(retrieved_episodes) if retrieved_episodes else 0

        kg_context: str = state_result.get("kg_context", "") or ""
        hops = len([ln for ln in kg_context.splitlines() if ln.strip() and not ln.startswith(" ")])

        episode_contexts = []
        for ep in (retrieved_episodes or []):
            episode_contexts.append(
                EpisodeContext(
                    id=ep.id,
                    score=round(ep.importance_score, 2),
                    text=ep.content[:120],
                ).model_dump()
            )

        node_contexts = []
        for line in kg_context.splitlines():
            stripped = line.strip()
            if stripped and not stripped.startswith("←") and not stripped.startswith("→"):
                node_contexts.append(NodeContext(name=stripped[:60], score=0.0).model_dump())

        avg_importance = (
            sum(ep.importance_score for ep in (retrieved_episodes or [])) / episodes_count
            if episodes_count > 0 else 0.0
        )

        done_payload = DoneEvent(
            meta=DoneMeta(
                episodes=episodes_count,
                hops=hops,
                tokens=token_estimate,
                latency=latency,
            ),
            context={
                "episodes": episode_contexts,
                "nodes": node_contexts,
                "merge": round(avg_importance, 2),
            },
        )
        yield _sse("done", done_payload.model_dump())

        ep_texts = [ep.content for ep in (retrieved_episodes or [])]
        kg_texts = [ln.strip() for ln in kg_context.splitlines() if ln.strip()]

        if req.mode == "question":
            try:
                from memoryweave.eval.events import TurnEvent
                eval_bus.emit(TurnEvent(
                    session_id=req.session_id,
                    user_id=user_session.user_id,
                    turn_number=session.turn_count,
                    question=req.message,
                    answer=response_text,
                    episode_texts=ep_texts,
                    kg_texts=kg_texts,
                    episode_embeddings=[],
                    kg_embedding=[],
                    system_tokens=token_estimate,
                    naive_tokens=token_estimate,
                    retrieval_latency_ms=0,
                    total_latency_ms=int(latency * 1000),
                    is_question_mode=True,
                ))
            except Exception:
                logger.exception("eval_bus emit failed for question mode turn %d", session.turn_count)
        else:
            write_task = asyncio.create_task(session.write_turn_async(
                req.message,
                response_text,
                total_latency_ms=int(latency * 1000),
                kg_context=kg_context,
                retrieved_episode_texts=ep_texts,
            ))
            try:
                # shield: a client disconnect must not cancel the memory write
                await asyncio.shield(write_task)
                yield _sse("memory_updated", {})
            except Exception:
                logger.exception("memory write failed for turn %d", session.turn_count)

    async def generate_or_error():
        try:
            async for chunk in generate():
                yield chunk
        except Exception:
            logger.exception("chat turn failed")
            hint = " Make sure Ollama is running." if req.provider == "ollama" else " Check your model settings."
            yield _sse("error", {"message": "The model did not respond." + hint})

    return StreamingResponse(
        generate_or_error(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


# ── GET /api/memory ───────────────────────────────────────────────────────────

def _map_entity_type(node_type: str) -> str:
    mapping = {
        "Person": "person",
        "Project": "concept",
        "Fact": "concept",
        "Organization": "concept",
        "Preference": "concept",
        "Event": "event",
    }
    return mapping.get(node_type, "concept")


@app.get("/api/memory", response_model=MemoryResponse)
async def get_memory(
    session_id: str = Query(...),
    provider: str = Query(default="ollama"),
    user_session: UserSession = Depends(verify_session),
    db: asyncpg.Connection = Depends(get_db),
):
    user_config = await ModelConfigRepo(db).load(user_session.user_id)
    row = await db.fetchrow("SELECT user_id FROM sessions WHERE id = $1", session_id)
    if row is not None and row["user_id"] is not None and row["user_id"] != user_session.user_id:
        raise HTTPException(status_code=403, detail="Not authorized to access this session")
    session: SessionState = await get_or_create_session(session_id, provider, user_config=user_config, user_id=user_session.user_id)

    working_turns: list[WorkingTurn] = []
    for msg in session.working.get():
        if isinstance(msg, HumanMessage):
            role = "user"
        elif isinstance(msg, AIMessage):
            role = "bot"
        else:
            role = "bot"
        working_turns.append(WorkingTurn(role=role, text=extract_text(msg.content)))

    all_episodes = session.episodic._store.list_all()
    now = datetime.now(timezone.utc)
    episode_list: list[EpisodeMemory] = []
    for ep in all_episodes:
        ts = ep.timestamp
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        hours_ago = (now - ts).total_seconds() / 3600
        episode_list.append(
            EpisodeMemory(
                id=ep.id,
                turn=ep.turn_number,
                hoursAgo=round(hours_ago, 2),
                importance=round(ep.importance_score, 3),
                decay=round(ep.importance_score, 3),
                text=ep.content[:120],
                entities=ep.entity_ids,
                history=[round(ep.importance_score, 3)] * 5,
            )
        )

    graph = session.kg.store._graph
    entity_list: list[EntityMemory] = []
    for name, attrs in graph.nodes(data=True):
        node_type = attrs.get("type", "")
        mapped_type = _map_entity_type(node_type)
        edge_weights = [
            d["weight"] for _, _, d in graph.out_edges(name, data=True) if "weight" in d
        ] + [
            d["weight"] for _, _, d in graph.in_edges(name, data=True) if "weight" in d
        ]
        avg_weight = round(sum(edge_weights) / len(edge_weights), 3) if edge_weights else 0.0
        entity_list.append(
            EntityMemory(
                id="e_" + name.lower().replace(" ", "_"),
                name=name,
                type=mapped_type,
                degree=graph.degree(name),
                weight=avg_weight,
                description=attrs.get("description", ""),
                kind=node_type,
            )
        )

    edge_list: list[EdgeMemory] = []
    for src, tgt, data in graph.edges(data=True):
        edge_list.append(
            EdgeMemory(
                s="e_" + src.lower().replace(" ", "_"),
                t="e_" + tgt.lower().replace(" ", "_"),
                rel=data.get("rel_type", ""),
                w=round(data.get("weight", 1.0), 3),
                active=bool(data.get("is_active", 1)) and not data.get("rel_type", "").startswith("previously_"),
            )
        )

    used = session.last_token_estimate
    budget = Budget(
        total=settings.context_token_budget,
        used=used,
        segments=[
            BudgetSegment(tier="working", tokens=int(used * 0.35)),
            BudgetSegment(tier="episodic", tokens=int(used * 0.45)),
            BudgetSegment(tier="kg", tokens=int(used * 0.20)),
        ],
    )

    return MemoryResponse(
        working_turns=working_turns,
        episodes=episode_list,
        entities=entity_list,
        edges=edge_list,
        budget=budget,
    )


# ── POST /api/sessions/reset ──────────────────────────────────────────────────

@app.post("/api/sessions/reset")
async def reset_sessions(user_session: UserSession = Depends(verify_session)):
    """Flush in-memory sessions so the next request reloads KG and episodes from storage."""
    count = clear_sessions()
    return {"cleared": count}


# ── POST /api/sessions/clear-memory ──────────────────────────────────────────

class ClearRequest(BaseModel):
    session_id: str
    provider: str = "ollama"
    target: str = "all"  # "all" | "episodic" | "kg" | "working"


@app.post("/api/sessions/clear-memory")
async def clear_memory(
    req: ClearRequest,
    user_session: UserSession = Depends(verify_session),
    db: asyncpg.Connection = Depends(get_db),
):
    """Wipe stored memory for a session. Only the session owner can clear."""
    row = await db.fetchrow("SELECT user_id FROM sessions WHERE id = $1", req.session_id)
    if row is not None:
        if row["user_id"] is None or row["user_id"] != user_session.user_id:
            raise HTTPException(status_code=403, detail="Not authorized to clear this session")

    user_config = await ModelConfigRepo(db).load(user_session.user_id)
    session: SessionState = await get_or_create_session(req.session_id, req.provider, user_config=user_config, user_id=user_session.user_id)

    cleared = []

    if req.target in ("all", "working"):
        session.working.clear()
        from memoryweave.db.redis_client import get_redis
        r = get_redis()
        if r is not None:
            # otherwise the next request restores the cleared messages from this snapshot
            await r.delete(f"working_mem:{req.session_id}:{user_session.user_id}")
        cleared.append("working")

    if req.target in ("all", "episodic"):
        session.episodic._store.clear()
        cleared.append("episodic")

    if req.target in ("all", "kg"):
        await session.kg.store.clear()
        cleared.append("kg")

    if req.target == "all":
        async with db.transaction():
            await db.execute("DELETE FROM turn_metrics WHERE session_id = $1", req.session_id)
            await db.execute("DELETE FROM sessions WHERE id = $1", req.session_id)
        cleared.append("eval")

    from memoryweave.api.session import _sessions
    key = f"{req.session_id}:{user_session.user_id}"
    _sessions.pop(key, None)

    return {"cleared": cleared}


# ── POST /api/memory/forget ──────────────────────────────────────────────────

class ForgetRequest(BaseModel):
    session_id: str
    provider: str = "ollama"
    source: str  # node names, as /api/memory lists them
    target: str


@app.post("/api/memory/forget")
async def forget_fact(
    req: ForgetRequest,
    user_session: UserSession = Depends(verify_session),
    db: asyncpg.Connection = Depends(get_db),
):
    """Delete one saved fact from the caller's own graph."""
    row = await db.fetchrow("SELECT user_id FROM sessions WHERE id = $1", req.session_id)
    if row is not None and row["user_id"] is not None and row["user_id"] != user_session.user_id:
        raise HTTPException(status_code=403, detail="Not authorized to change this session")
    user_config = await ModelConfigRepo(db).load(user_session.user_id)
    session: SessionState = await get_or_create_session(req.session_id, req.provider, user_config=user_config, user_id=user_session.user_id)
    if not session.kg.store.forget_edge(req.source, req.target):
        raise HTTPException(status_code=404, detail="No such fact")
    await session.kg.store.save()
    return {"forgotten": [req.source, req.target]}


# ── GET /api/health ───────────────────────────────────────────────────────────

@app.get("/api/health")
async def health():
    return {"status": "ok"}
