"""SIGTERM must actually stop the combined process (it is how hosts stop a service)."""
import importlib.util
import pathlib
import signal

import pytest


@pytest.mark.parametrize("signum", [signal.SIGTERM, signal.SIGINT])
def test_stop_signals_exit_the_process(signum):
    path = pathlib.Path(__file__).resolve().parents[2] / "start-all.py"
    spec = importlib.util.spec_from_file_location("start_all_under_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    previous = {s: signal.getsignal(s) for s in (signal.SIGTERM, signal.SIGINT)}
    try:
        module._install_signal_handlers()
        with pytest.raises(SystemExit):
            signal.raise_signal(signum)
        assert module._shutdown_event.is_set()
    finally:
        for s, handler in previous.items():
            signal.signal(s, handler)
