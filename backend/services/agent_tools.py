"""Permissions and bounded local operations for the AKKI workflow graph."""
import json
import operator
import re
from dataclasses import dataclass
from decimal import Decimal, localcontext


@dataclass(frozen=True)
class Agent:
    name: str
    role: str
    tools: tuple[str, ...]
    example: str


KB = "knowledge_base"
CALC = "calculate"
TEXT = "text_stats"
JSON = "json_summary"

AGENTS = {
    "planner": Agent("Planner", "Break a task into steps and estimate effort.", (KB, CALC), "Calculate 12 × 45 minutes and plan the work."),
    "defender": Agent("Defender", "Review policies and supplied event records.", (KB, JSON), 'Summarize the JSON structure of {"events":[1,2]}.'),
    "analyst": Agent("Analyst", "Interpret structured data and check calculations.", (KB, JSON, CALC), "Calculate the ratio of 42 to 120."),
    "researcher": Agent("Researcher", "Find and compare evidence in uploaded documents.", (KB, TEXT), "Search my documents for project milestones."),
    "creator": Agent("Creator", "Draft and refine text to length constraints.", (KB, TEXT), "Count the words in: A clear plan saves time."),
    "tutor": Agent("Tutor", "Explain concepts and work through examples.", (KB, CALC), "Calculate 144 divided by 12 and explain the result."),
    "coding_assistant": Agent("Coding assistant", "Explain code and inspect JSON structure.", (KB, JSON, TEXT), 'Inspect the keys and types in {"ready":true,"count":3}.'),
    "sigma": Agent("Sigma", "Check arithmetic and explain quantitative reasoning.", (KB, CALC), "Calculate 0.125 × 128 using the calculator."),
}

TOOLS = {
    KB: 'Search the current user’s documents. Args: {"query":"search terms"}',
    CALC: 'Decimal arithmetic. Args: {"op":"add|subtract|multiply|divide","a":"12","b":"3"}',
    TEXT: 'Count words, characters and lines. Args: {"text":"sample"}',
    JSON: 'Inspect JSON structure without returning values. Args: {"text":"[1,2]"}',
}
OPS = {"add": operator.add, "subtract": operator.sub,
       "multiply": operator.mul, "divide": operator.truediv}


def decimal_operand(value):
    if type(value) not in (str, int, float) or not re.fullmatch(r"-?[0-9]{1,24}(?:\.[0-9]{1,24})?", str(value)):
        raise ValueError("Expected a bounded decimal")
    return Decimal(str(value))


def local_tool(name, args):
    if name == CALC:
        if set(args) != {"op", "a", "b"} or args["op"] not in OPS:
            raise ValueError("Invalid arithmetic request")
        with localcontext() as ctx:
            ctx.prec = 96
            return str(OPS[args["op"]](decimal_operand(args["a"]), decimal_operand(args["b"])))
    text = args.get("text")
    if set(args) != {"text"} or not isinstance(text, str) or len(text) > 16000:
        raise ValueError("Expected up to 16000 characters")
    if name == TEXT:
        return json.dumps({"characters": len(text), "words": len(text.split()), "lines": len(text.splitlines())})
    if name == JSON:
        value = json.loads(text)
        result = {"type": type(value).__name__}
        if isinstance(value, (list, dict)):
            result["size"] = len(value)
        if isinstance(value, dict):
            result["fields"] = {k[:80]: type(v).__name__ for k, v in list(value.items())[:24]}
        return json.dumps(result)
    raise ValueError("Unknown operation")
