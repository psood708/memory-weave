"""End-to-end check against the real model: short, correct answers in both chat modes.

Slow (~5 min) and needs Ollama. Answers vary between tries, so each question passes on 2 of 3.
"""
import re

import pytest
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage

from memoryweave.agents.graph import _BASE_SYSTEM, _QUESTION_SYSTEM
from memoryweave.agents.kg_agent import KGAgent
from memoryweave.agents.working_memory import WorkingMemoryAgent
from memoryweave.core.config import settings
from memoryweave.core.context_budget import build_context_block, format_context_block
from memoryweave.core.llm import extract_text, get_llm
from memoryweave.memory.kg_backend import FileKGBackend
from memoryweave.memory.kg_store import KnowledgeGraphStore

pytestmark = pytest.mark.usefixtures("require_ollama")

SAID = [
    "I am Alex, a data engineer at Brightpath. My manager is Priya.",
    "I am building Project Atlas, a recommendation engine that uses PostgreSQL and Redis.",
    "Atlas has to launch on February 15. Daniel is designing its interface.",
    "Priya also leads Project Beacon, and Daniel used to work at Orbit Labs.",
    "Atlas has moved to March 10.",
]
NO = r"don.t know|not connected"
QUESTIONS = [
    ("how is daniel connected to brightpath?", "atlas", NO),
    ("When does Atlas launch?", "march 10", "feb"),
    ("Who is my manager?", "priya", NO),
    ("What is Priya's phone number?", "don.t know", None),
]


@pytest.fixture(scope="module")
def memory(tmp_path_factory):
    kg = KGAgent(store=KnowledgeGraphStore(FileKGBackend(str(tmp_path_factory.mktemp("kg"))), "u1"))
    working = WorkingMemoryAgent()
    for text in SAID:
        kg.update_graph_sync(kg.fused_extract(text), "")
        working.add(HumanMessage(content=text))
        working.add(AIMessage(content="Got it."))
    return kg, working


def _ask(kg, working, question: str, mode: str) -> str:
    block = build_context_block(
        working="" if mode == "question" else working.format_for_context(),
        episodes="",
        kg=kg.retrieve_context(kg.find_seed_nodes(question)),
        token_budget=settings.context_token_budget,
    )
    system = (_QUESTION_SYSTEM if mode == "question" else _BASE_SYSTEM) + "\n\n" + format_context_block(block)
    return extract_text(get_llm().invoke([SystemMessage(content=system), HumanMessage(content=question)]).content)


@pytest.mark.parametrize("mode", ["question", "memory"])
@pytest.mark.parametrize("question,want,bad", QUESTIONS)
def test_short_correct_answer(memory, mode, question, want, bad):
    answers = [_ask(*memory, question, mode) for _ in range(3)]
    good = [a for a in answers
            if re.search(want, a, re.I) and not (bad and re.search(bad, a, re.I)) and len(a.split()) <= 25]
    assert len(good) >= 2, answers


def test_statement_gets_a_short_acknowledgement(memory):
    reply = _ask(*memory, "Atlas has moved to March 10.", "memory")
    assert len(reply.split()) <= 15 and not re.search(r"don.t (know|have)", reply, re.I), reply
