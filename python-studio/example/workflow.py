from typing import TypedDict
from langgraph.graph import StateGraph, START, END
from langgraph.checkpoint.memory import InMemorySaver
from agents import normalize, classify, resolve, escalate


class Ticket(TypedDict, total=False):
    text: str
    priority: str
    result: str


def route(state: Ticket):
    return state["priority"]


builder = StateGraph(Ticket)
builder.add_node("normalize", normalize)
builder.add_node("classify", classify)
builder.add_node("resolve", resolve)
builder.add_node("escalate", escalate)
builder.add_edge(START, "normalize")
builder.add_edge("normalize", "classify")
builder.add_conditional_edges("classify", route, {"normal": "resolve", "urgent": "escalate"})
builder.add_edge("resolve", END)
builder.add_edge("escalate", END)
graph = builder.compile(checkpointer=InMemorySaver())
