"""Validate the actual study request and model-output schemas used for quizzes."""

import pytest
from pydantic import ValidationError

from app.core.constants import DEFAULT_QUESTION_COUNT, MAX_PDF_PAGES
from app.schemas.chat import ChatPlan
from app.schemas.context import AuthorizedScope, ExecutionContext
from app.schemas.jobs import PdfLimits
from app.schemas.study import Question, QuizOutput, StudyRequest


@pytest.fixture
def context():
    return ExecutionContext(user_id="owner-1", run_id="run-1", scope=AuthorizedScope(scope_id="selected"))


def question(kind="choice"):
    result = {
        "kind": kind, "prompt": "Which structure is FIFO?", "options": ["Queue", "Stack"],
        "correctIndex": 0, "explanation": "A queue removes the earliest item.",
        "referenceAnswer": "", "rubric": [], "language": "", "starterCode": "", "citationNumbers": [1],
    }
    if kind != "choice":
        result.update(
            prompt="Explain or implement the FIFO principle.", options=[], correctIndex=None,
            referenceAnswer="The first item added is the first removed.",
            rubric=[{"description": "Explain the approach accurately.", "maxPoints": 2}],
        )
    if kind == "code":
        result.update(language="python", starterCode="def enqueue(queue, item):\n    pass\n")
    return result


def test_defaults_come_from_editable_policy_constants(context):
    policy = PdfLimits(max_bytes=1000000)
    request = StudyRequest(kind="quiz", context=context)
    plan = ChatPlan(action="generate_quiz", query="", chunk_ids=[], clarification="")
    assert policy.max_pages == MAX_PDF_PAGES
    assert request.count == plan.count == DEFAULT_QUESTION_COUNT
    assert request.format == plan.format == "auto"


def test_user_can_request_another_count_or_format(context):
    request = StudyRequest(kind="quiz", context=context, instruction="Practice writing", count=3, format="written")
    assert request.count == 3
    assert request.format == "written"


@pytest.mark.parametrize("count", [0, 11, True, "5"])
def test_study_request_rejects_invalid_counts(context, count):
    with pytest.raises(ValidationError):
        StudyRequest(kind="quiz", context=context, count=count)


def test_a_generated_quiz_can_mix_choice_written_and_code():
    output = QuizOutput(
        supported=True, limitation="", title="Queues", questions=[question(kind) for kind in ("choice", "written", "code")],
    )
    parsed = QuizOutput.model_validate_json(output.model_dump_json())
    assert [q.kind for q in parsed.questions] == ["choice", "written", "code"]
    assert parsed.questions[2].starterCode == "def enqueue(queue, item):\n    pass\n"
    assert parsed.questions[2].language == "python"


@pytest.mark.parametrize("answer", [-1, 2, True])
def test_choice_answer_must_identify_a_real_option(answer):
    with pytest.raises(ValidationError):
        Question.model_validate({**question(), "correctIndex": answer})


def test_choice_questions_require_distinct_options():
    with pytest.raises(ValidationError):
        Question.model_validate({**question(), "options": ["Queue", " queue "]})


@pytest.mark.parametrize("kind", ["written", "code"])
def test_open_answers_require_a_reference_and_nonempty_rubric(kind):
    payload = question(kind)
    for change in ({"referenceAnswer": ""}, {"rubric": []}):
        with pytest.raises(ValidationError):
            Question.model_validate({**payload, **change})


def test_written_question_cannot_use_choice_answer_fields():
    with pytest.raises(ValidationError):
        Question.model_validate({**question("written"), "options": ["Queue", "Stack"], "correctIndex": 0})


@pytest.mark.parametrize("language", ["", " "])
def test_code_question_requires_a_language(language):
    with pytest.raises(ValidationError):
        Question.model_validate({**question("code"), "language": language})


def test_unknown_format_is_rejected_by_the_request_and_output(context):
    with pytest.raises(ValidationError):
        Question.model_validate({**question(), "kind": "unknown"})
    with pytest.raises(ValidationError):
        StudyRequest(kind="quiz", context=context, format="unknown")


def test_question_ids_are_assigned_by_express_not_the_model():
    with pytest.raises(ValidationError):
        Question.model_validate({**question(), "id": "model-selected-id"})


@pytest.mark.parametrize("override", [{"user_id": "forged-owner"}, {"specialist": "unknown"}])
def test_study_request_cannot_override_identity_or_select_arbitrary_specialists(context, override):
    with pytest.raises(ValidationError):
        StudyRequest.model_validate({"kind": "quiz", "context": context, **override})
