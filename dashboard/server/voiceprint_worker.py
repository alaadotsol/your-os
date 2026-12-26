#!/usr/bin/env python3
"""
Local WeSpeaker ResNet293-LM ONNX speaker embedding extractor for YourOS.
Reads a JSON job batch from stdin, decodes requested segments via ffmpeg to
16 kHz mono PCM, extracts L2-normalized 256-dim speaker embeddings using
sherpa-onnx (exact built-in Kaldi 80-dim fbank + CMN), and writes JSON to stdout.
"""
import json
import math
import os
import subprocess
import sys
import numpy as np
import sherpa_onnx


def find_ffmpeg() -> str:
    for p in ("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"):
        if os.path.exists(p):
            return p
    return "ffmpeg"


def decode_pcm_16k(ffmpeg_bin: str, audio_path: str, start_sec: float | None = None, duration_sec: float | None = None) -> np.ndarray:
    cmd = [ffmpeg_bin, "-v", "error", "-nostdin"]
    if start_sec is not None and start_sec > 0:
        cmd += ["-ss", f"{start_sec:.3f}"]
    cmd += ["-i", audio_path]
    if duration_sec is not None and duration_sec > 0:
        cmd += ["-t", f"{duration_sec:.3f}"]
    cmd += ["-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if proc.returncode != 0 or not proc.stdout:
        return np.zeros(0, dtype=np.float32)
    samples = np.frombuffer(proc.stdout, dtype=np.int16).astype(np.float32) / 32768.0
    return samples


def trim_silence(samples: np.ndarray, sr: int = 16000, frame_ms: int = 30) -> np.ndarray:
    """Lightweight energy VAD trim so leading/trailing silence does not dilute embeddings."""
    if samples.size == 0:
        return samples
    frame_len = max(1, int(sr * frame_ms / 1000))
    n_frames = samples.size // frame_len
    if n_frames <= 4:
        return samples
    reshaped = samples[: n_frames * frame_len].reshape(n_frames, frame_len)
    rms = np.sqrt(np.mean(reshaped * reshaped, axis=1) + 1e-12)
    peak = float(np.max(rms))
    if peak < 1e-4:
        return samples
    thresh = max(0.004, peak * 0.08)
    voiced = reshaped[rms >= thresh]
    if voiced.size < int(sr * 0.6):
        return samples
    return voiced.reshape(-1)


def compute_rms_db(samples: np.ndarray) -> float:
    if samples.size == 0:
        return -60.0
    rms = float(np.sqrt(np.mean(samples * samples) + 1e-12))
    return round(20.0 * math.log10(max(rms, 1e-6)), 2)


def main() -> None:
    raw = sys.stdin.read()
    req = json.loads(raw)
    model_path = req["model_path"]
    jobs = req.get("jobs", [])
    num_threads = int(req.get("num_threads", 4))

    if not os.path.exists(model_path):
        print(json.dumps({"ok": False, "error": f"ONNX model not found: {model_path}"}))
        sys.exit(1)

    cfg = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
        model=model_path,
        num_threads=num_threads,
        debug=False,
        provider="cpu",
    )
    if not cfg.validate():
        print(json.dumps({"ok": False, "error": "Invalid sherpa_onnx SpeakerEmbeddingExtractorConfig"}))
        sys.exit(1)

    extractor = sherpa_onnx.SpeakerEmbeddingExtractor(cfg)
    ffmpeg_bin = find_ffmpeg()
    sr = 16000
    max_samples = sr * 32  # cap at 32s of voiced speech per speaker cluster

    results = []
    for job in jobs:
        job_id = str(job.get("id", ""))
        audio_path = str(job.get("audio_path", ""))
        segments = job.get("segments") or []

        if not audio_path or not os.path.exists(audio_path):
            results.append({"id": job_id, "ok": False, "error": "Audio file not found"})
            continue

        chunks: list[np.ndarray] = []
        total_samples = 0

        if segments:
            # Sort longest segments first (prefer >= 2s turns; fallback to shorter turns if needed)
            ordered = sorted(
                segments,
                key=lambda s: float(s.get("end_sec", 0)) - float(s.get("start_sec", 0)),
                reverse=True,
            )
            for seg in ordered:
                if total_samples >= max_samples:
                    break
                start_s = max(0.0, float(seg.get("start_sec", 0.0)))
                end_s = max(start_s, float(seg.get("end_sec", 0.0)))
                dur_s = min(12.0, end_s - start_s)
                if dur_s < 0.35:
                    continue
                pcm = decode_pcm_16k(ffmpeg_bin, audio_path, start_s, dur_s)
                if pcm.size > 0:
                    chunks.append(pcm)
                    total_samples += pcm.size
        else:
            pcm = decode_pcm_16k(ffmpeg_bin, audio_path, 0.0, 35.0)
            if pcm.size > 0:
                chunks.append(pcm)
                total_samples += pcm.size

        if not chunks:
            results.append({"id": job_id, "ok": False, "error": "Could not decode audio samples"})
            continue

        merged = np.concatenate(chunks)[:max_samples]
        rms_db = compute_rms_db(merged)
        voiced = trim_silence(merged, sr=sr)
        duration_sec = round(float(voiced.size) / sr, 2)

        if voiced.size < int(sr * 0.5):
            results.append({
                "id": job_id,
                "ok": False,
                "duration_sec": duration_sec,
                "rms_db": rms_db,
                "error": "Audio segment too short (< 0.5s)",
            })
            continue

        stream = extractor.create_stream()
        stream.accept_waveform(sample_rate=sr, waveform=voiced.tolist())
        stream.input_finished()
        if not extractor.is_ready(stream):
            results.append({
                "id": job_id,
                "ok": False,
                "duration_sec": duration_sec,
                "rms_db": rms_db,
                "error": "Insufficient speech frames for embedding extraction",
            })
            continue

        emb = np.asarray(extractor.compute(stream), dtype=np.float32)
        norm = float(np.linalg.norm(emb))
        if norm > 0:
            emb = emb / norm

        results.append({
            "id": job_id,
            "ok": True,
            "duration_sec": duration_sec,
            "rms_db": rms_db,
            "embedding": [round(float(x), 6) for x in emb.tolist()],
        })

    print(json.dumps({
        "ok": True,
        "dim": int(extractor.dim),
        "model": os.path.splitext(os.path.basename(model_path))[0],
        "results": results,
    }))


if __name__ == "__main__":
    main()
