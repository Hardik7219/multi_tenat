# ML / RAG Service Bug & Problem Report (`ml/`)

Audit of the FastAPI + Qdrant + Ollama/OpenAI RAG service in `ml/`.

---

## Summary by Severity

| Severity | Count | Key Themes |
| --- | --- | --- |
| **Critical** | 3 | Arbitrary local file read via `IngestRequest.file_path`, single unbatched embedding request crashing/timing out on large docs, CWD-dependent `.env` loading + token env confusion |
| **High** | 13 | Unvalidated `tenant_settings` causing `AttributeError` 500s, event-loop blocking ingestion, duplicate vectors on re-ingest, broken `has_knowledge_base()` zero-vector cosine check, missing Qdrant payload indexes, silent wrong LLM provider fallback, `OpenAIProvider.check_health()` ignoring `base_url`, `qwen3:8b` `<think>` leak, UTF-8-only TXT crash, encrypted/merged DOCX/PDF extraction gaps, chunker token-limit/overlap bugs, prompt injection, non-constant-time auth token check |
| **Medium** | 7 | Unbatched Qdrant upserts, collection dimension mismatch hidden, duplicated/unused `OllamaService`, duplicated provider message assembly, per-request `httpx.AsyncClient` creation, internal error details leaked in 500s, broken test imports & missing test coverage |
| **Low** | 2 | Debug `print()` & unused imports, unpinned/unused dependencies in `requirements.txt` |

---

## 1. Configuration, Startup & Authentication (`config.py`, `main.py`, `dependencies.py`, `router.py`, `ml/.env`)

### 1.1 [CRITICAL] CWD-Dependent `.env` Loading & Confusing Dual Token Env Vars
- **Files:**
  - `ml/src/config.py` (lines 41–47)
  - `ml/.env`
- **Problem:**
  - `Settings` sets `api_internal_token: str` (required, no default) and `env_file=".env"`. If the service is launched from the repo root (e.g. `uvicorn ml.src.main:app` or `python -m ...`), Pydantic looks for `<repo>/.env` instead of `ml/.env`, crashing on startup with `ValidationError: api_internal_token Field required`.
  - `ml/.env` defines **both** `API_INTERNAL_TOKEN` (used by `ml/src/config.py`) and `ML_INTERNAL_TOKEN` (along with `ML_SERVICE_URL`, `ML_TIMEOUT_MS`, `UPLOADS_ROOT`), creating confusion with `api/.env`'s `ML_INTERNAL_TOKEN`. If one is rotated without the other, all `api` -> `ml` calls fail with `401`.
- **Fix:** Resolve `env_file` relative to `Path(__file__).resolve().parent.parent / ".env"` and remove unused `ML_*` variables from `ml/.env`.

### 1.2 [HIGH] Non-Constant-Time Token Comparison & Unvalidated Empty Token
- **File:** `ml/src/rag/router.py` (line 52)
- **Problem:** `if not token or token != settings.api_internal_token:` uses `!=` instead of `hmac.compare_digest`, exposing a timing side-channel, and `config.py` does not enforce `min_length=1` on `api_internal_token` (an empty string in `.env` passes startup and breaks all requests).
- **Fix:** Validate `api_internal_token` as non-empty in `Settings` and compare with `hmac.compare_digest(token, settings.api_internal_token)`.

### 1.3 [HIGH] Silent Fallback to `OllamaProvider` on Unknown `LLM_PROVIDER` & Unchecked Startup Config
- **Files:**
  - `ml/src/dependencies.py` (lines 51–97)
  - `ml/src/main.py` (lines 20–26)
- **Problem:**
  - `get_llm_provider()` only checks `if provider == "openai":` and falls back to `OllamaProvider` for anything else. Any typo (e.g., `LLM_PROVIDER=opneai`) or unsupported value (e.g., `anthropic` or `groq`, which are commented out) silently uses local Ollama instead of failing loudly.
  - `lifespan()` in `main.py` only initializes `get_qdrant_service()`. It never calls `get_rag_pipeline()` or `get_llm_provider()`, so misconfigurations like `LLM_PROVIDER=openai` with `OPENAI_API_KEY=""` (which raises `ValueError` in `OpenAIProvider.__init__`) are not caught at startup — they crash the first `/rag/query` or `/rag/health` request with HTTP 500.
- **Fix:** Raise `ValueError` for unknown `llm_provider` values and initialize/validate `get_rag_pipeline()` during `lifespan` startup.

### 1.4 [MEDIUM] Missing Qdrant Client Shutdown Cleanup & Unclean `requirements.txt`
- **Files:**
  - `ml/src/main.py` (lines 20–29)
  - `ml/requirements.txt` (lines 1–10)
- **Problem:**
  - `AsyncQdrantClient` created in `QdrantService` is never closed (`await client.close()`) on FastAPI shutdown.
  - `requirements.txt` has no pinned versions, includes `qdrant-client[fastembed]` (heavy unused `fastembed` extra since embeddings use Ollama), and includes `python-multipart` (unused because `/rag/ingest` accepts JSON `file_path`, not file uploads).

### 1.5 [MEDIUM] Internal Exception Details Leaked in HTTP 500 Responses
- **File:** `ml/src/rag/router.py` (lines 93, 134, 184, 218)
- **Problem:** `raise HTTPException(status_code=500, detail=f"Internal error: {exc}")` forwards raw internal exception messages (file paths, hostnames, Qdrant/Ollama error strings) in API responses.

---

## 2. Schemas & Input / Security Validation (`rag_schemas.py`, `router.py`, `base_provider.py`)

### 2.1 [CRITICAL] Arbitrary Local File Read via Unconstrained `IngestRequest.file_path`
- **Files:**
  - `ml/src/rag/schemas/rag_schemas.py` (lines 29–33)
  - `ml/src/rag/ingestion/extractor.py` (lines 30–50)
- **Problem:** `IngestRequest.file_path` accepts **any** filesystem path string, and `extract_text()` opens it as long as the file exists and ends with `.pdf`, `.docx`, or `.txt`. There is no path-containment check ensuring the path lives inside an allowed uploads root or inside the specific `tenant_id` subdirectory.
- **Impact:** Any buggy or compromised caller (or path-injection upstream) can ingest another tenant's uploaded documents or arbitrary server `.txt`/`.pdf`/`.docx` files into the requesting tenant's Qdrant vector space.
- **Fix:** Configure an allowed `UPLOADS_ROOT` in `ml/src/config.py`, resolve symlinks via `Path.resolve()`, and enforce `resolved_path.is_relative_to(uploads_root / tenant_id)`.

### 2.2 [HIGH] Unvalidated `tenant_settings` Dict Causes `AttributeError` (HTTP 500)
- **Files:**
  - `ml/src/rag/schemas/rag_schemas.py` (lines 81–87)
  - `ml/src/rag/generation/base_provider.py` (lines 80–109, 163)
  - `ml/src/rag/generation/ollama_service.py` (lines 37–66, 109)
- **Problem:** `QueryRequest.tenant_settings` is typed as `dict[str, Any]` with no nested Pydantic validation. In `build_system_prompt()`:
  - `profile = tenant_settings.get("profile", {})` returns `None` if JSON contains `"profile": null`, causing `profile.get(...)` to raise `AttributeError: 'NoneType' object has no attribute 'get'` -> unhandled HTTP 500. Same for `ai`, `support`, and `policies`.
  - `for name, text in policy_map.items(): if text.strip():` and `if custom_instructions.strip()` crash with `AttributeError` if any policy/instruction field is `null` or non-string.
- **Fix:** Define a nested Pydantic schema for `tenant_settings` (with `or {}` / `or ""` guards in `build_system_prompt`).

### 2.3 [HIGH] `IngestRequest` & `QueryRequest` Missing Cross-Field & History Bounds Validation
- **File:** `ml/src/rag/schemas/rag_schemas.py` (lines 34–45, 88–94)
- **Problem:**
  - `chunk_size` (`ge=100, le=2000`) and `chunk_overlap` (`ge=0, le=400`) allow `chunk_overlap >= chunk_size` (e.g., `100` and `200`), which passes Pydantic validation and fails deeper in `chunk_text`.
  - `conversation_history` has no max list length or per-message character limit, allowing oversized histories to overflow the LLM context window.

---

## 3. Document Ingestion, Extraction & Chunking (`pipeline.py`, `extractor.py`, `chunker.py`, `processor.py`)

### 3.1 [HIGH] Synchronous Document Processing Blocks the FastAPI Async Event Loop
- **File:** `ml/src/rag/pipeline.py` (lines 82–88)
- **Problem:** `async def ingest_document(...)` calls synchronous CPU/disk-heavy `process_document(...)` directly without `await asyncio.to_thread(...)`.
- **Impact:** Parsing large PDFs/DOCX files with `pypdf`, `python-docx`, and `tiktoken` freezes the entire uvicorn worker event loop, stalling `/rag/query` and `/health` for all tenants.
- **Fix:** Run `process_document` via `await asyncio.to_thread(...)`.

### 3.2 [HIGH] `_extract_txt` Crashes on Non-UTF-8 Text Files
- **File:** `ml/src/rag/ingestion/extractor.py` (lines 103–104)
- **Problem:** `path.read_text(encoding="utf-8-sig")` fails with `UnicodeDecodeError` on Latin-1 / Windows-1252 `.txt` files (common in Windows/Word/CSV exports with smart quotes or currency symbols).
- **Fix:** Try `utf-8-sig`, then fall back to `cp1252` / `latin-1` (or `errors="replace"`).

### 3.3 [HIGH] `_extract_docx` Skips Headers/Footers & Duplicates Merged Table Cells; `_extract_pdf` Rejects Owner-Restricted PDFs
- **File:** `ml/src/rag/ingestion/extractor.py` (lines 70–100)
- **Problem:**
  - `_extract_docx` iterates `document.iter_inner_content()`, which ignores headers, footers, and footnotes, and `row.cells` repeats merged cell contents across spanned columns.
  - `_extract_pdf` rejects any PDF with `reader.is_encrypted` without attempting `reader.decrypt("")` first (many readable PDFs have copy/print owner restrictions with an empty user password).

### 3.4 [HIGH] `chunk_text` Can Exceed `chunk_size` and Drops Overlap After Long Sentences
- **File:** `ml/src/rag/ingestion/chunker.py` (lines 72–99, 147–168)
- **Problem:**
  1. **Token limit overshoot:** Line 150 checks `current_tokens + unit_tokens > chunk_size` by summing individual `unit_tokens`, **excluding** the `"\n"` delimiter tokens added by `"\n".join(current_units)` on lines 151/168. With many short lines, the joined chunk can exceed `chunk_size` tokens.
  2. **Zero overlap fallback:** In `_select_overlap` (lines 87–94), if the trailing unit in `current_units` has `unit_tokens > overlap`, the loop immediately `break`s and returns `[]`, giving **zero overlap** between chunks.
  3. **Hard-cut long sentences:** `_split_long_sentence` (lines 62–68) splits strictly by `chunk_size` tokens with no overlap and can split mid-word on unbroken strings (URLs, tokens, tables).

### 3.5 [LOW] Debug `print()` & Unused Imports in Ingestion Modules
- **Files:**
  - `ml/src/rag/ingestion/extractor.py` (line 29): `print("file path",file_path)`
  - `ml/src/rag/ingestion/processor.py` (line 4): unused `from typing import Literal, Sequence`

---

## 4. Embeddings, Retrieval & Qdrant Vector Store (`embedding_service.py`, `qdrant_service.py`, `retrieval_service.py`)

### 4.1 [CRITICAL] Single Unbatched Embedding Call Times Out / Fails on Large Documents
- **Files:**
  - `ml/src/rag/pipeline.py` (lines 95–99)
  - `ml/src/rag/embeddings/embedding_service.py` (lines 50–60)
- **Problem:** `generate_embeddings` sends every chunk of a document in a single `POST /api/embed` HTTP request (`input: [f"{task}: {text}" for text in texts]`).
- **Impact:** Large documents (dozens/hundreds of chunks) can exceed `OLLAMA_TIMEOUT` (120s) or Ollama memory/batch limits, failing the whole ingestion. In addition, `nomic-embed-text` context limits may be exceeded when `IngestRequest.chunk_size` is near `2000` (`cl100k_base` tokens != Nomic WordPiece/BERT tokens).
- **Fix:** Batch embedding calls (e.g., 16–32 chunks per request) using a shared `httpx.AsyncClient` and cap safe `chunk_size` for the embedding model.

### 4.2 [HIGH] Re-Ingesting a Document Creates Duplicate Vectors in Qdrant
- **Files:**
  - `ml/src/rag/pipeline.py` (lines 103–110)
  - `ml/src/rag/vector_store/qdrant_service.py` (lines 98–118)
- **Problem:** `upsert_chunks` assigns a fresh random `uuid.uuid4()` to every chunk and `ingest_document` never deletes existing points for `(tenant_id, document_id)` beforehand.
- **Impact:** Retrying or re-running ingestion for the same `document_id` leaves stale/duplicate chunks in Qdrant, wasting storage and filling `top_k` with duplicate hits.
- **Fix:** Delete existing chunks for `(tenant_id, document_id)` before upserting (or use deterministic UUIDv5 IDs + stale-tail cleanup).

### 4.3 [HIGH] `RetrievalService.has_knowledge_base()` Uses a Zero Vector with Cosine Similarity
- **File:** `ml/src/rag/retrieval/retrieval_service.py` (lines 86–103)
- **Problem:**
  ```python
  hits = await self.qdrant_service.search(
      tenant_id=tenant_id,
      query_vector=[0.0] * self.embedding_service.expected_dimensions,
      top_k=1,
      score_threshold=0.0,
  )
  ```
  The collection uses `Distance.COSINE` (`qdrant_service.py:59`). A zero vector has undefined/0 cosine similarity, and `except Exception: return False` silently masks any Qdrant/scoring error.
- **Fix:** Use `client.count(collection_name=..., count_filter=tenant_filter, exact=False)` (or `scroll(..., limit=1)`) instead of vector search.

### 4.4 [HIGH] Missing Qdrant Payload Indexes on `tenant_id` and `document_id`
- **File:** `ml/src/rag/vector_store/qdrant_service.py` (lines 44–61)
- **Problem:** `ensure_collection()` creates the collection without calling `create_payload_index` for `tenant_id` or `document_id` (`PayloadSchemaType.KEYWORD`).
- **Impact:** Every tenant-scoped search and document/tenant deletion performs unindexed payload filtering as the shared collection grows.

### 4.5 [MEDIUM] Unbatched Qdrant Upsert & Silent Dimension Mismatch on Existing Collection
- **File:** `ml/src/rag/vector_store/qdrant_service.py` (lines 52–61, 114–118)
- **Problem:**
  - `upsert_chunks` sends all points in one HTTP call (large documents can hit Qdrant's request payload limit).
  - `ensure_collection` does not verify that an existing collection's vector `size` matches `self.embedding_dimensions` if `EMBEDDING_MODEL` / `EMBEDDING_DIMENSIONS` is changed later.

---

## 5. LLM Generation & Prompting (`base_provider.py`, `ollama_provider.py`, `openai_provider.py`, `ollama_service.py`)

### 5.1 [HIGH] `OpenAIProvider.check_health()` Hardcodes `api.openai.com` and Ignores `self.base_url`
- **File:** `ml/src/rag/generation/openai_provider.py` (lines 33, 40, 117–120)
- **Problem:** `OpenAIProvider.__init__` accepts `base_url` for OpenAI-compatible APIs (Groq, Azure, Together, etc.), and `generate_response()` posts to `self.base_url`. However, `check_health()` hardcodes `https://api.openai.com/v1/models`!
- **Impact:** When using any non-OpenAI provider via `OPENAI_BASE_URL`, `/rag/health` sends the third-party API key to OpenAI, gets `401`, and reports `"llm": "unreachable"` (`"status": "degraded"`).
- **Fix:** Derive the models endpoint from `self.base_url` (or perform a minimal compatible check against `self.base_url`).

### 5.2 [HIGH] `OllamaProvider.check_health()` Uses Fragile Substring Matching (`self.model in m`)
- **File:** `ml/src/rag/generation/ollama_provider.py` (line 122)
- **Problem:** `any(self.model in m for m in models)` returns `True` when `self.model` is a substring of another installed tag (e.g., `"llama3"` matches `"llama3.2:latest"`, `"qwen3:8b"` matches `"qwen3:8b-instruct"`), even though `/api/chat` with `self.model` fails with 404.

### 5.3 [HIGH] `qwen3:8b` Thinking Output (`<think>...</think>`) Not Disabled or Stripped
- **Files:**
  - `ml/src/config.py` (line 29)
  - `ml/src/rag/generation/ollama_provider.py` (lines 75–84, 108–112)
- **Problem:** Default `LLM_MODEL` is `qwen3:8b`. Qwen3 models emit internal `<think>...</think>` reasoning blocks inside `message.content` unless disabled (`"think": False`) or stripped, and thinking tokens eat into `num_predict: 1024`.
- **Impact:** Internal chain-of-thought `<think>` tags can leak directly into customer support ticket replies, or consume the 1024-token budget before the answer finishes.

### 5.4 [HIGH] Prompt Injection Exposure & Unbounded Context Window Assembly
- **File:** `ml/src/rag/generation/base_provider.py` (lines 141–184)
- **Problem:**
  - `company_name`, `custom_instructions`, `policies`, and retrieved chunk `text` (sourced from uploaded files) are inserted directly into the prompt without boundary markers or sanitization.
  - Neither `OllamaProvider` nor `OpenAIProvider` budgets total tokens across system prompt + last 10 `conversation_history` turns + retrieved chunks + current query.

### 5.5 [MEDIUM] Duplicate Dead `OllamaService` & Duplicated Provider Logic
- **Files:**
  - `ml/src/rag/generation/ollama_service.py` (lines 10–236)
  - `ml/src/rag/generation/ollama_provider.py` (lines 41–113)
  - `ml/src/rag/generation/openai_provider.py` (lines 42–112)
- **Problem:**
  - `ollama_service.py` (`OllamaService`) is never imported or used anywhere; it duplicates `OllamaProvider` and `BaseLLMProvider` with slightly divergent prompt formatting.
  - `OllamaProvider` and `OpenAIProvider` duplicate message/history/context assembly instead of sharing a method on `BaseLLMProvider`.
  - Both create a new `httpx.AsyncClient` on every call instead of reusing a persistent client.
  - `OpenAIProvider` sends `max_tokens: 1024`, which newer OpenAI reasoning models reject in favor of `max_completion_tokens`.

---

## 6. Tests (`ml/test_documents/`)

### 6.1 [MEDIUM] Inconsistent Import Paths, CWD Dependency & Missing Pipeline/Router Tests
- **Files:**
  - `ml/test_documents/test_embedding_service.py` (lines 4–6)
  - `ml/test_documents/test_extractor.py` (lines 4–8)
  - `ml/test_documents/test_processor.py` (line 7)
- **Problem:**
  - `test_embedding_service.py` imports `from config import settings` and `from rag.embeddings...` (requiring `PYTHONPATH=ml/src`), whereas `test_chunker.py`, `test_extractor.py`, and `test_processor.py` import `from src.rag...` (requiring `PYTHONPATH=ml`).
  - `test_extractor.py` and `test_processor.py` use relative `"test_documents/..."` paths, failing unless run with `cwd=ml/`.
  - No unit/integration tests exist for `router.py`, `pipeline.py`, `qdrant_service.py`, `retrieval_service.py`, `base_provider.py`, `ollama_provider.py`, or `openai_provider.py`.
