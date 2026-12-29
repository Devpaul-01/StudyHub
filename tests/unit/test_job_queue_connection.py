"""Job payloads are binary: a worker on a text-decoding connection crashes on its first job."""
from services.job_queue import queue_connection


def test_worker_connection_returns_raw_bytes():
    assert not queue_connection.connection_pool.connection_kwargs.get("decode_responses")
