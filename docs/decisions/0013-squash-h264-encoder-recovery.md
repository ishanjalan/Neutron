# ADR-0013: Squash lets the browser select an H.264 encoder

- Status: accepted
- Date: 2026-12-05
- Related: ADR-0006, ADR-0012

## Context

`encode-avc` was the most frequent specific Squash failure in the GoatCounter snapshot that
prompted this change. Squash requested hardware H.264 both when probing support and when encoding.
The default output format is MP4 with H.264.

## Decision

Use WebCodecs `no-preference` for both the H.264 probe and encoding so the browser can select a
hardware or software encoder. If the H.264 probe still fails, explain the limitation and offer
a one-click WebM retry when VP9 is available. The retry changes the format for that video only.

## Consequences

Software H.264 can be slower. Users who need MP4 can keep that choice and try a different browser
or device. The existing `encode-avc` event still measures failed H.264 probes.
