"""SONIC SUITE — Realtime & Asynchronous Collaboration Relay Server.

A lightweight, single-file Python FastAPI + WebSocket + SQLite/DuckDB-ready
relay server for synchronizing the 24 standalone HTML synthesizers across
distributed devices and asynchronous collaborators.

Usage:
    uvicorn synth_collab_relay:app --host 0.0.0.0 --port 8765
"""

from datetime import datetime, timezone
import json
import sqlite3
from typing import Any, Dict, List, Set
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="Sonic Suite Distributed Synth Relay", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

DB_PATH = "synth_collab_lineage.db"


def init_db() -> None:
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS patch_lineage (
                patch_id TEXT PRIMARY KEY,
                room_id TEXT NOT NULL,
                parent_patch_id TEXT,
                origin_synth TEXT NOT NULL,
                created_at TEXT NOT NULL,
                envelope_json TEXT NOT NULL
            )
            """
        )
        conn.commit()


init_db()


class PatchSubmission(BaseModel):
    room_id: str = "studio-alpha"
    envelope: Dict[str, Any]


class RoomManager:
    """Manages active WebSocket peers and latest room state per room."""

    def __init__(self) -> None:
        self.rooms: Dict[str, Set[WebSocket]] = {}
        self.latest_state: Dict[str, Dict[str, Any]] = {}

    async def connect(self, room_id: str, ws: WebSocket) -> None:
        await ws.accept()
        self.rooms.setdefault(room_id, set()).add(ws)
        if room_id in self.latest_state:
            await ws.send_text(json.dumps(self.latest_state[room_id]))

    def disconnect(self, room_id: str, ws: WebSocket) -> None:
        if room_id in self.rooms:
            self.rooms[room_id].discard(ws)

    async def broadcast(self, room_id: str, payload: Dict[str, Any], sender: WebSocket | None = None) -> None:
        self.latest_state[room_id] = payload
        dead: List[WebSocket] = []
        for peer in self.rooms.get(room_id, set()):
            if peer is sender:
                continue
            try:
                await peer.send_text(json.dumps(payload))
            except Exception:
                dead.append(peer)
        for d in dead:
            self.disconnect(room_id, d)


manager = RoomManager()


@app.get("/health")
def health_check() -> Dict[str, Any]:
    return {
        "status": "ok",
        "activeRooms": list(manager.rooms.keys()),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.post("/rooms/{room_id}/patches")
async def save_patch_snapshot(room_id: str, body: PatchSubmission) -> Dict[str, Any]:
    env = body.envelope
    lineage = env.get("lineage", {})
    patch_id = lineage.get("patchId") or f"p-{int(datetime.now(timezone.utc).timestamp())}"
    parent_id = lineage.get("parentPatchId")
    origin_synth = lineage.get("originSynth", "unknown-synth")
    created_at = lineage.get("createdAt") or datetime.now(timezone.utc).isoformat()

    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            INSERT OR REPLACE INTO patch_lineage
            (patch_id, room_id, parent_patch_id, origin_synth, created_at, envelope_json)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (patch_id, room_id, parent_id, origin_synth, created_at, json.dumps(env)),
        )
        conn.commit()

    frame = {"type": "PATCH_STATE", "room": room_id, "sender": origin_synth, "envelope": env}
    await manager.broadcast(room_id, frame)
    return {"status": "saved", "patchId": patch_id, "room": room_id}


@app.get("/rooms/{room_id}/lineage")
def get_room_lineage(room_id: str, limit: int = 25) -> Dict[str, Any]:
    with sqlite3.connect(DB_PATH) as conn:
        rows = conn.execute(
            """
            SELECT patch_id, parent_patch_id, origin_synth, created_at, envelope_json
            FROM patch_lineage
            WHERE room_id = ?
            ORDER BY created_at DESC
            LIMIT ?
            """,
            (room_id, limit),
        ).fetchall()
    items = [
        {
            "patchId": r[0],
            "parentPatchId": r[1],
            "originSynth": r[2],
            "createdAt": r[3],
            "envelope": json.loads(r[4]),
        }
        for r in rows
    ]
    return {"room": room_id, "count": len(items), "patches": items}


@app.websocket("/ws/{room_id}")
async def room_websocket(websocket: WebSocket, room_id: str) -> None:
    await manager.connect(room_id, websocket)
    try:
        while True:
            raw = await websocket.receive_text()
            data = json.loads(raw)
            await manager.broadcast(room_id, data, sender=websocket)
    except WebSocketDisconnect:
        manager.disconnect(room_id, websocket)
