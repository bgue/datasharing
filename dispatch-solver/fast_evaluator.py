"""The Rust scorer behind the `Evaluator` protocol:  python kit/check.py --evaluator fast_evaluator:FastEvaluator   (add :OneCore for one thread)"""
import ctypes
import json
import os
import pathlib

import numpy as np

from interfaces import Instance, PlanBatch, Scores

LIB = ctypes.CDLL(str(pathlib.Path(__file__).resolve().parent / "core/target/release/libdispatch_core.so"))
LIB.dispatch_new.restype, LIB.dispatch_new.argtypes = ctypes.c_void_p, [ctypes.c_char_p]
LIB.dispatch_score.restype, LIB.dispatch_score.argtypes = None, [ctypes.c_void_p, ctypes.c_size_t, *[ctypes.c_void_p] * 4, ctypes.c_size_t]
LIB.dispatch_free.restype, LIB.dispatch_free.argtypes = None, [ctypes.c_void_p]


class FastEvaluator:
    threads = os.cpu_count() or 1

    def __init__(self, inst: Instance) -> None:
        self.handle = LIB.dispatch_new(json.dumps(inst.problem).encode())
        if not self.handle:
            raise ValueError("the Rust core cannot read this problem")

    def evaluate(self, batch: PlanBatch) -> Scores:
        order, ptr = np.ascontiguousarray(batch.order, np.int32), np.ascontiguousarray(batch.ptr, np.int32)
        goals, broken = np.empty((len(order), 8)), np.empty((len(order), 11))
        LIB.dispatch_score(self.handle, len(order), order.ctypes.data, ptr.ctypes.data, goals.ctypes.data, broken.ctypes.data, self.threads)
        return Scores(goals, broken)

    def __del__(self) -> None:
        if getattr(self, "handle", None):
            LIB.dispatch_free(self.handle)


class OneCore(FastEvaluator):
    threads = 1
