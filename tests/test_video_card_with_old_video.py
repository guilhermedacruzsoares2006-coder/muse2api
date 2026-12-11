"""A prior video in the thread must not hide a new poster-only result."""
import json
from pathlib import Path
from types import SimpleNamespace

from test_video_late_attachment import load_waiter


def test_new_video_card_opens_when_prior_video_is_already_visible():
    source = Path(__file__).resolve().parents[1] / "engine.py"
    scope = load_waiter(source)
    clock = SimpleNamespace(now=0.0)
    scope["time"] = SimpleNamespace(time=lambda: clock.now,
                                    sleep=lambda seconds: setattr(clock, "now", clock.now + seconds))
    waiter = scope["Waiter"]()
    opened = []

    def js(script):
        if "card.click();return true" in script:
            opened.append(True)
            return True
        return json.dumps({"cnt": 1, "txt": "", "tail": "", "stop": False,
                           "path": "/thread/fixture"})

    def attachments():
        result = [{"tid": "video", "src": "blob:old", "vSrc": "blob:old",
                   "hasVideo": True, "w": 720, "h": 1280}]
        if opened:
            result.append({"tid": "video-lightbox", "src": "blob:new", "vSrc": "blob:new",
                           "hasVideo": True, "w": 720, "h": 1280})
        else:
            result.append({"tid": "hatch-chat-attachment-presentation-video",
                           "src": "blob:cover", "vSrc": "", "hasVideo": False,
                           "w": 720, "h": 1280})
        return result

    waiter.page = SimpleNamespace(js=js)
    waiter._scroll_bottom = lambda: None
    waiter.attachments = attachments
    result = waiter._wait_attachment("", 5, "video", baseline_sources={"blob:old"})
    assert opened == [True]
    assert result["vSrc"] == "blob:new"
