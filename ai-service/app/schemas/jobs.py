"""Upload limits and job metadata used by the ingestion worker."""

from typing import Literal

from app.core.constants import MAX_PDF_PAGES
from app.schemas.base import Contract, PositiveCount, Text


class PdfLimits(Contract):
    """Apply the page-policy default and an explicit byte limit to a saved source."""

    max_pages: PositiveCount = MAX_PDF_PAGES
    max_bytes: PositiveCount


class IngestionJob(Contract):
    job_id: Text
    document_id: Text
    source_version: Text
    storage_key: Text
    source_type: Literal["document", "note"] = "document"
    limits: PdfLimits
