"""Structured, bounded results for study reports and reviewed transcription."""
from typing import Literal
from pydantic import Field, StrictInt, model_validator
from app.schemas.base import Contract
from app.schemas.learning import LearningContext

class ReportRequest(Contract):
    attempt: dict
    context: LearningContext

class ReportObservation(Contract):
    questionId: str = Field(min_length=1, max_length=20)
    comment: str = Field(min_length=1, max_length=600)

class SessionReport(Contract):
    overview: str = Field(min_length=1, max_length=1600)
    strengths: tuple[ReportObservation, ...] = Field(max_length=5)
    focusAreas: tuple[ReportObservation, ...] = Field(max_length=5)
    nextSteps: tuple[str, ...] = Field(max_length=5)

class DiscoveryRankRequest(Contract):
    context: LearningContext
    cards: tuple[dict, ...] = Field(min_length=3, max_length=3)
    interests: str = Field(default='', max_length=300)

class DiscoveryRank(Contract):
    cardIndex: StrictInt = Field(ge=0, le=2)
    topic: str = Field(min_length=1, max_length=80)
    reason: str = Field(min_length=1, max_length=300)
    relevance: StrictInt = Field(ge=0, le=100)

class DiscoveryRanking(Contract):
    cards: tuple[DiscoveryRank, ...] = Field(min_length=3, max_length=3)

    @model_validator(mode='after')
    def unique_cards(self):
        if {c.cardIndex for c in self.cards} != {0, 1, 2}:
            raise ValueError('Rank each supplied card once.')
        return self

class TranscriptPage(Contract):
    number: StrictInt = Field(ge=1, le=100)
    text: str = Field(max_length=12000)
    uncertain: tuple[str, ...] = Field(default=(), max_length=30)

class Transcription(Contract):
    title: str = Field(min_length=1, max_length=200)
    pages: tuple[TranscriptPage, ...] = Field(min_length=1, max_length=100)
    warnings: tuple[str, ...] = Field(max_length=5)
