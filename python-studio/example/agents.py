from langchain_core.runnables import RunnableLambda
from langchain_core.prompts import PromptTemplate


def normalize(state):
    clean = RunnableLambda(lambda s: " ".join(s.strip().lower().split()))
    return {"text": clean.invoke(state["text"])}


def classify(state):
    urgent = "outage" in state["text"]
    return {"priority": "urgent" if urgent else "normal"}


def resolve(state):
    template = PromptTemplate.from_template("Support queue | {text}")
    return {"result": template.invoke(state).to_string()}


def escalate(state):
    return {"result": "Page on-call | " + state["text"]}
