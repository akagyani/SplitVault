"""Exercise the isolated benchmark and guard deterministic query budgets."""

import pytest

from benchmarks.read_api import Sample, benchmark, percentile, summarize, valid_payload


def test_metrics_nearest_rank_and_failed_payload():
    assert percentile([], .95) is None
    assert percentile([4, 1, 3, 2], .50) == 2
    assert percentile([4, 1, 3, 2], .95) == 4
    metrics = summarize([
        Sample(200, 1.2, True, 2, 2),
        Sample(200, 0.1, False, 0, 0),
        Sample(429, 0.2, False, 0, 0),
        Sample(0, 15_000, False, 0, 0),
    ])
    assert metrics["successful"] == 1
    assert metrics["failed"] == 3
    assert metrics["status_counts"] == {"0": 1, "200": 2, "429": 1}
    assert metrics["p95_ms"] == 1.2
    assert not valid_payload("/api/v1/receipts", {"receipts": [{"refId": "1"}]}, 2, 1)


@pytest.mark.parametrize("rows,requests,levels,limit", [
    (0, 12, [1], 10),
    (100, 3, [1], 10),
    (100, 12, [1, 1], 10),
    (100, 12, [13], 10),
    (100, 12, [1], 0),
])
async def test_benchmark_rejects_invalid_workload(rows, requests, levels, limit):
    with pytest.raises(ValueError):
        await benchmark(rows, requests, levels, limit)


async def test_read_benchmark_bounded_query_counts():
    result = await benchmark(rows=20, requests=24, levels=[1, 4], limit=5)
    assert result["rows_per_table"] == 20
    budgets = {
        "/api/v1/livez": 0,
        "/api/v1/readyz": 1,
        "/api/v1/pools": 2,
        "/api/v1/transfers": 2,
        "/api/v1/mandates": 2,
        "/api/v1/receipts": 2,
    }
    for scenario in result["scenarios"]:
        assert scenario["requests"] == 24
        assert scenario["successful"] == 24
        assert scenario["failed"] == 0
        for path, route in scenario["routes"].items():
            assert route["requests"] == 4
            assert route["max_sql_statements_per_request"] == budgets[path]
            assert route["max_selects_per_request"] == budgets[path]
            assert 0 <= route["p50_ms"] <= route["p95_ms"] <= route["p99_ms"]
