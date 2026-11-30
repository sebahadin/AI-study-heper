"""Validate the source, job and tool boundaries used by the running service."""

import pytest
from pydantic import ValidationError

from app.schemas.context import AuthorizedScope, ExecutionContext, SourceReference
from app.schemas.evidence import Citation, EmbeddedChunk, Passage
from app.schemas.jobs import IngestionJob, PdfLimits
from app.schemas.indexing import PdfIndexReceipt


@pytest.fixture
def source():
    return SourceReference(source_id="pdf-1", source_type="document", source_version="v1")


def test_standalone_documents_and_empty_scopes_are_representable(source):
    assert source.book_id is None
    assert AuthorizedScope(scope_id="empty").sources == ()


def test_trusted_context_is_immutable_including_nested_scope(source):
    context = ExecutionContext(
        user_id="owner-1", run_id="run-1",
        scope=AuthorizedScope(scope_id="scope-1", sources=(source,)),
    )
    with pytest.raises(ValidationError):
        context.user_id = "other-user"
    with pytest.raises(ValidationError):
        context.scope.sources = ()
    with pytest.raises(ValidationError):
        context.scope.sources[0].source_version = "v2"


@pytest.mark.parametrize("limits", [
    {}, {"max_pages": 20}, {"max_pages": 0, "max_bytes": 1000},
    {"max_pages": 20, "max_bytes": -1}, {"max_pages": True, "max_bytes": 1000},
    {"max_pages": "20", "max_bytes": 1000},
])
def test_pdf_policy_requires_positive_limits_and_explicit_bytes(limits):
    with pytest.raises(ValidationError):
        PdfLimits.model_validate(limits)


def test_job_does_not_require_a_book():
    job = IngestionJob(
        job_id="job-1", document_id="pdf-1", source_version="v1",
        storage_key="private/documents/file.pdf", limits=PdfLimits(max_bytes=500000),
    )
    assert job.document_id == "pdf-1"
    assert "book_id" not in job.model_dump()


def test_pdf_citations_need_real_page_ranges(source):
    with pytest.raises(ValidationError):
        Citation(chunk_id="chunk-1", source=source, locator="page unknown")
    with pytest.raises(ValidationError):
        Citation(chunk_id="chunk-1", source=source, locator="pages 4-2", page_start=4, page_end=2)
    assert Citation(chunk_id="chunk-1", source=source, locator="page 4", page_start=4).page_start == 4


def test_notes_use_paragraph_locators_without_invented_pages():
    source = SourceReference(source_id="note-1", source_type="note", source_version="v2")
    citation = Citation(chunk_id="chunk-1", source=source, locator="paragraph 2")
    assert citation.page_start is None
    with pytest.raises(ValidationError):
        Citation(chunk_id="chunk-1", source=source, locator="paragraph 2", page_start=1)


def test_verified_index_receipt_preserves_the_source_snapshot(source):
    receipt = PdfIndexReceipt(
        source=source, embedding_model="embedding-model-version", index_version="index-v1",
        expected_chunks=8, indexed_chunks=8,
    )
    parsed = PdfIndexReceipt.model_validate_json(receipt.model_dump_json())
    assert parsed.source == source
    assert parsed.indexed_chunks == parsed.expected_chunks
    assert "status" not in parsed.model_dump()  # Only Express can mark a source ready.


@pytest.mark.parametrize("expected,indexed", [(8, 7), (8, 9), (0, 0)])
def test_partial_empty_and_overcounted_indexes_cannot_return_a_receipt(source, expected, indexed):
    with pytest.raises(ValidationError):
        PdfIndexReceipt(
            source=source, embedding_model="embedding-model-version", index_version="index-v1",
            expected_chunks=expected, indexed_chunks=indexed,
        )


def test_worker_job_metadata_cannot_override_trusted_identity():
    with pytest.raises(ValidationError):
        IngestionJob(
            job_id="job-1", document_id="pdf-1", source_version="v1", storage_key="private/pdf-1.pdf",
            limits=PdfLimits(max_bytes=500000), user_id="forged-owner",
        )


@pytest.mark.parametrize("embedding", [(), (float("nan"),), (float("inf"),)])
def test_embedding_records_reject_empty_or_nonfinite_vectors(source, embedding):
    passage = Passage(
        citation=Citation(chunk_id="chunk-1", source=source, locator="page 1", page_start=1),
        text="A passage from a standalone PDF.",
    )
    with pytest.raises(ValidationError):
        EmbeddedChunk(passage=passage, embedding_model="embedding-v1", embedding=embedding)



@pytest.mark.parametrize("override", [{"user_id": "other-user"}, {"context": {}}, {"scope": {}}])
def test_model_visible_search_arguments_exclude_trusted_fields(override):
    from app.schemas.tools import SearchMaterialsArguments

    with pytest.raises(ValidationError):
        SearchMaterialsArguments.model_validate({"query": "memory", **override})


def test_fetch_arguments_require_passage_ids():
    from app.schemas.tools import FetchPassagesArguments

    with pytest.raises(ValidationError):
        FetchPassagesArguments(chunk_ids=())
    assert FetchPassagesArguments(chunk_ids=("chunk-1",)).chunk_ids == ("chunk-1",)
