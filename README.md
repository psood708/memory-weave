# MemoryWeave

A chat that remembers what you tell it. Every saved fact shows a receipt you can undo, every answer can show how it knows, and everything it remembers is in a graph you can search and edit.

[![MemoryWeave demo](docs/demo/memoryweave-demo.gif)](docs/demo/memoryweave-demo.mp4)

*Click the preview for the full video.*

## How it works

Each message reads from three kinds of memory at once: the last few turns, earlier chats found by similarity (Chroma), and a knowledge graph of people, projects and facts (NetworkX, stored in Postgres). The best of these fit into a token budget, the model answers, and new facts are saved in the background.

Stack: FastAPI + LangGraph, Next.js 14, Postgres, Redis, Chroma, Docker Compose.

## Quickstart

Needs Docker, plus [Ollama](https://ollama.com) or an API key for Groq or Hugging Face.

```bash
git clone https://github.com/psood708/memory-weave.git
cd memory-weave
cp .env.example .env
```

Fill in `.env`:

```env
AUTH_SECRET=        # openssl rand -base64 32
ENCRYPTION_KEY=     # python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
LLM_PROVIDER=ollama # or groq | huggingface

# Sign in with Google...
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
# ...or skip sign-in on your own machine (never in production)
BYPASS_AUTH=true
```

```bash
docker compose up -d --build --force-recreate
```

Open http://localhost:3000. With Ollama, start it on the host first (`ollama serve`); the containers reach it at `host.docker.internal`. On Linux, if that name doesn't resolve, use `172.17.0.1` in `docker-compose.yml`.

## Providers

| `LLM_PROVIDER` | Set | Notes |
|---|---|---|
| `ollama` | `OLLAMA_MODEL` (default `qwen3.5:9b`) | Local, no key |
| `groq` | `GROQ_API_KEY` | Fastest |
| `huggingface` | `HF_API_KEY`, `HF_MODEL` | HF Inference API |

You can switch provider and model per user in Settings, without a restart.

## Tests

```bash
uv sync && uv run pytest tests/ memoryweave/tests/ -q
cd frontend && npm install && npm test
```

Most tests need no services. The database ones need `docker compose up -d postgres chroma redis`.

## Layout

```
memoryweave/   API (api/), agents (agents/), memory stores (memory/), eval (eval/)
frontend/      Next.js app: chat, memory panel, files, insights, settings
docs/demo/     the demo video
```
