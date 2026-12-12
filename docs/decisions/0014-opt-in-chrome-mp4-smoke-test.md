# ADR-0014: Run Squash’s MP4 smoke test in installed Chrome

- Status: accepted
- Date: 2026-12-12
- Related: ADR-0006, ADR-0013

## Context

Squash defaults to H.264 video in MP4. The shared browser smoke suite uses headless Chromium and
exercises the WebM export path. That leaves the default MP4 output and AAC audio unverified by the
shared suite.

## Decision

Add an opt-in Playwright project for installed Chrome. It compresses a short video with audio,
downloads the MP4, and uses `ffprobe` to verify that both streams decode. Keep the default smoke
suite runnable on headless Chromium alone. The invocation lives in `TESTING.md`.

## Revisit if

We need this check on every pull request or the default CI browser reliably encodes both H.264 and
AAC on our runners.
