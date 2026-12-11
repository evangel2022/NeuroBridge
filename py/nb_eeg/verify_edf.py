"""
Cross-validates the in-house TypeScript-free EDF facts against pyedflib.

This script reads a real EDF file with pyedflib (an independent, widely used
implementation) and prints the header facts and a few sample values as JSON.
`scripts/verify-edf-parser.mjs` compares these against our own TypeScript
parser, so a silent divergence in either would be caught.
"""

from __future__ import annotations

import json
import sys

import numpy as np
import pyedflib


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"error": "usage: verify_edf.py <file.edf>"}))
        return 2

    path = sys.argv[1]
    with pyedflib.EdfReader(path) as reader:
        ns = reader.signals_in_file
        labels = reader.getSignalLabels()
        sample_freqs = reader.getSampleFrequencies()
        fs = float(sample_freqs[0])
        start = reader.getStartdatetime()
        patient = reader.getPatientCode()
        record = reader.getRecordingAdditional() if hasattr(reader, "getRecordingAdditional") else ""

        # Read a fixed window from the middle of the file for value comparison.
        n_samples = reader.getNSamples()[0]
        start_sample = max(0, n_samples // 2)
        n_read = min(400, n_samples - start_sample)

        signal_start = None
        # Locate the first channel that is not an annotation channel.
        for i in range(ns):
            if labels[i].upper() not in ("EDF ANNOTATIONS", "STATUS"):
                signal_start = i
                break
        if signal_start is None:
            signal_start = 0

        values = reader.readSignal(signal_start, start_sample, n_read, digital=False)
        first_label = labels[signal_start]
        first_unit = reader.getPhysicalDimension(signal_start)

        payload = {
            "path": path,
            "signalCount": ns,
            "labels": labels,
            "sampleFrequencies": [float(x) for x in sample_freqs],
            "sampleRate": fs,
            "sampleCount": int(n_samples),
            "patientCode": patient,
            "recordingAdditional": record,
            "startDatetime": start.isoformat(),
            "probe": {
                "channelIndex": signal_start,
                "channelLabel": first_label,
                "unit": first_unit,
                "startSample": int(start_sample),
                "count": int(n_read),
                "values": [float(v) for v in values],
            },
        }
        print(json.dumps(payload))
    return 0


if __name__ == "__main__":
    sys.exit(main())
