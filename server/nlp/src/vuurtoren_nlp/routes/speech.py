"""Spoken clips, the Dutch voice and speech recognition."""

from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse, JSONResponse, Response

from vuurtoren_nlp.audio import clip_path
from vuurtoren_nlp.errors import ServiceError

router = APIRouter()


@router.get("/audio/{voice}/{clip}.mp3")
def audio_clip(voice: str, clip: str) -> Response:
    """A spoken starter word or sentence from the ``audio-nl`` pack; 404 when there is none."""
    path = clip_path(voice, clip)
    if path is None:
        return JSONResponse({"detail": "No such clip."}, status_code=404)
    # A clip's id comes from its text: the same id is always the same sound.
    return FileResponse(
        path, media_type="audio/mpeg", headers={"Cache-Control": "max-age=31536000, immutable"}
    )


@router.get("/speech")
def speech(text: str, rate: float = 1.0) -> Response:
    """``text`` said by the Dutch voice (Piper) as WAV: for words without a recording on a computer
    without a Dutch system voice. 503 when the voice is not installed."""
    from vuurtoren_nlp.speech import synthesize

    audio = synthesize(text, rate)
    return Response(audio, media_type="audio/wav", headers={"Cache-Control": "max-age=86400"})


@router.post("/listen")
async def listen(request: Request) -> dict[str, str]:
    """What was said in a WAV recording (16-bit PCM) of one Dutch sentence: the speaking
    exercise. 503 when speech recognition (asr-nl) is not installed."""
    from vuurtoren_nlp.listen import transcribe

    body = await request.body()
    if len(body) > 4_000_000:
        raise ServiceError(413, "Say one sentence.")
    return {"text": transcribe(body)}
