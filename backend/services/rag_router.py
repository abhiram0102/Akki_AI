"""Opt-in failover for single-turn RAG prompts. Never log prompt content."""
import asyncio
import logging
import os
import time
from contextlib import nullcontext

from backend.services.langfuse_service import tracer

try:
    from opentelemetry import trace
except ImportError:
    trace = None

log = logging.getLogger(__name__)


def converse(messages, temperature):
    import boto3
    from botocore.config import Config

    client = boto3.client("bedrock-runtime", config=Config(
        connect_timeout=4, read_timeout=45, retries={"total_max_attempts": 1}))
    response = client.converse(
        modelId=os.environ["BEDROCK_MODEL_ID"],
        messages=[{"role": m["role"], "content": [{"text": m["content"]}]} for m in messages],
        inferenceConfig={"temperature": float(temperature), "maxTokens": 4096},
    )
    return "".join(block.get("text", "") for block in response["output"]["message"]["content"])


async def generate(provider, messages, options):
    if provider == "gemini":
        from backend.services.ai_service import ai_service
        return await ai_service.chat_completion(messages, **options)
    temperature = options.get("temperature", 0.2)
    if provider == "ollama":
        from backend.services.ollama_service import ollama_service
        return await ollama_service.chat(messages, temperature=temperature)
    if provider == "bedrock":
        return await asyncio.to_thread(converse, messages, temperature)
    raise ValueError("Unknown RAG provider")


class RagRouter:
    async def chat_completion(self, messages, **options):
        order = list(dict.fromkeys(p.strip().lower() for p in
                     os.getenv("RAG_PROVIDERS", "gemini").split(",")))
        if not set(order) <= {"gemini", "ollama", "bedrock"}:
            raise ValueError("Invalid RAG_PROVIDERS")
        for index, provider in enumerate(order):
            if index:
                await asyncio.sleep(0.25 * 2 ** (index - 1))
            started = time.monotonic()
            event = tracer.start_trace("rag.completion", input={"provider": provider})
            attributes = {"provider": provider, "attempt": index + 1, "success": False}
            context = (trace.get_tracer(__name__).start_as_current_span(
                "rag.completion", record_exception=False) if trace else nullcontext())
            with context as span:
                try:
                    result = await generate(provider, messages, options)
                    if not result or not result.strip():
                        raise ValueError("Empty completion")
                    attributes["success"] = True
                    return result
                except Exception as exc:
                    log.warning("RAG %s failed (%s)", provider, type(exc).__name__)
                    if index == len(order) - 1:
                        raise
                finally:
                    attributes["duration_ms"] = (time.monotonic() - started) * 1000
                    if span is not None:
                        span.set_attributes(attributes)
                    event.end(output=attributes)


router = RagRouter()
