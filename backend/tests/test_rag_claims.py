import asyncio
import os
import unittest
from unittest.mock import AsyncMock, patch

from backend.services.rag_service import RAGService
from backend.services.rag_router import router


class RagChecks(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.rag = RAGService()

    def test_budget(self):
        self.assertEqual(self.rag.retrieval_limit("short"), 4)
        self.assertEqual(self.rag.retrieval_limit("compare A and B"), 8)
        self.assertEqual(self.rag.retrieval_limit("many " * 100), 12)

    async def test_threshold_and_order(self):
        chunks = [dict(content="x", score=x, score_kind=k) for x, k in
                  [(1, "fts"), (.86, "cosine"), (.85, "cosine")]]
        grade = AsyncMock(return_value=[{"relevant": False}] * 2)
        self.rag._grade_uncertain = grade
        results = await self.rag._grade_documents_batch("q", chunks)
        grade.assert_awaited_once_with("q", [chunks[0], chunks[2]])
        self.assertEqual([g["relevant"] for g in results], [False, True, False])

    async def test_batch(self):
        self.rag.embedding_provider = "ollama"
        with patch("backend.services.ollama_service.ollama_service.embed",
                   new=AsyncMock(return_value=[[1.0]] * 5)) as embed:
            self.assertEqual(await self.rag._embed_batch(["x"] * 5), [[1.0]] * 5)
            embed.assert_awaited_once_with(["x"] * 5)

    @patch.dict(os.environ, TAVILY_API_KEY="")
    async def test_scope_without_embeddings(self):
        self.rag._generate_embedding = AsyncMock(return_value=None)
        self.rag._retrieve_chunks = AsyncMock(return_value=[])
        self.rag._direct_ai_answer = AsyncMock(return_value={})
        await self.rag.query("short", user_id="owner")
        self.rag._retrieve_chunks.assert_awaited_once_with("short", None, 4, owner_id="owner")

    async def test_failover(self):
        with patch.dict(os.environ, RAG_PROVIDERS="bedrock,gemini,ollama"), \
             patch("backend.services.rag_router.generate", new=AsyncMock(
                 side_effect=[TimeoutError(), "", "answer"])) as call, \
             patch("asyncio.sleep", new=AsyncMock()) as delay:
            self.assertEqual(await router.chat_completion([]), "answer")
            self.assertEqual([c.args[0] for c in call.await_args_list], ["bedrock", "gemini", "ollama"])
            self.assertEqual([c.args[0] for c in delay.await_args_list], [.25, .5])

    @patch.dict(os.environ, TAVILY_API_KEY="test")
    async def test_empty_retrieval_rewrites_before_web_search(self):
        self.rag._generate_embedding = AsyncMock(return_value=None)
        self.rag._retrieve_chunks = AsyncMock(return_value=[])
        self.rag._rewrite_query = AsyncMock(return_value="better")
        self.rag._web_search = AsyncMock(return_value=[])
        self.rag._direct_ai_answer = AsyncMock(return_value={})
        await self.rag.query("short", user_id="owner")
        self.rag._web_search.assert_awaited_once_with("better")
