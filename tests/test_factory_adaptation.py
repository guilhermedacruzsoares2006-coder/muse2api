"""O que a Fábrica precisa que continue igual quando o projeto oficial é atualizado."""
import asyncio
import hashlib
import json
import re
import time
from types import SimpleNamespace

import pytest

from test_system_managed_videos import app, isolate_service_state, _inline_to_thread  # noqa: F401
import engine as engine_module
import managed_prompts

PNG = ("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAA"
       "AABJRU5ErkJggg==")
SHA = lambda text: hashlib.sha256(text.encode()).hexdigest()[:16]


def _account(**extra):
    account = {"id": "acc-1", "label": "a", "enabled": True, "ok": True, "note": "",
               "cookies": {"hatch_sess": "x"}, "cookies_exp": {}, **extra}
    app.store.accounts.append(account)
    return account


def _video(**extra):
    return app.VideoRequest(**{"prompt": "She pours tea. Slow push in.", "duration": 10, "size": "1280x720",
                               "account_id": "acc-1", "system_managed": True, **extra})


class _NoThread:
    def __init__(self, *args, **kwargs):
        pass

    def start(self):
        pass


@pytest.fixture
def no_worker(monkeypatch):
    monkeypatch.setattr(app.asyncio, "to_thread", _inline_to_thread)
    monkeypatch.setattr(app.threading, "Thread", _NoThread)


# ------------------------------------------------------------------ textos congelados
def test_managed_video_prompt_is_frozen():
    one = managed_prompts.build_managed_video_prompt(_video(image=PNG), [PNG], ["image"])
    two = managed_prompts.build_managed_video_prompt(
        _video(images=[PNG, PNG], extra="Use a primeira imagem como quadro inicial."), [PNG, PNG], ["image", "image"])
    assert one == ("基于我本次上传的参考图片附件作为第一帧参考图（严禁使用历史图片或任何其他图像，必须严格以我当前刚刚上传并附带在此处的"
                   "这张图片为起始帧）：生成一个16:9宽屏横屏图生视频（16:9 widescreen landscape video，时长严格为 10 秒）："
                   "She pours tea. Slow push in.")
    assert two == ("基于我本次上传的 2 张参考图片生成视频（以第一张作为主要起始画面，其余图片作为主体、场景与风格参考，"
                   "严禁使用历史图片或其他图像）：生成一个16:9宽屏横屏图生视频（16:9 widescreen landscape video，"
                   "时长严格为 10 秒）：She pours tea. Slow push in.，Use a primeira imagem como quadro inicial.")


def test_managed_requests_use_the_frozen_prompts(no_worker):
    _account()
    out = asyncio.run(app.create_video(_video(image=PNG), "key-1", None))
    sent = app.store.tasks[out["id"]]["api_prompt"]
    assert sent == managed_prompts.build_managed_video_prompt(_video(image=PNG), [PNG], ["image"])
    assert "通道要求" not in sent
    req = app.ImageRequest(prompt="use @Image1 as style", image=PNG, account_id="acc-1", system_managed=True)
    body = json.loads(app.create_image_task(req, "img-1", None).body)
    task = app.store.tasks[body["id"]]
    assert task["api_prompt"] == managed_prompts.build_managed_image_prompt(req, [PNG], ["image"])
    assert task["account_id_requested"] == "acc-1" and task["system_managed"] is True


# ------------------------------------------------------------------ conta fixada
def test_openapi_still_announces_the_pinned_image_account():
    props = app.app.openapi()["components"]["schemas"]["ImageRequest"]["properties"]
    assert "account_id" in props and "system_managed" in props


@pytest.mark.parametrize("fields,key,status", [
    ({"account_id": "acc-1"}, "k", 400),
    ({"system_managed": True}, "k", 400),
    ({"account_id": "nope", "system_managed": True}, "k", 404),
    ({"account_id": "acc-1", "system_managed": True}, None, 400),
])
def test_pinned_image_contract(no_worker, fields, key, status):
    _account()
    with pytest.raises(app.HTTPException) as caught:
        app.create_image_task(app.ImageRequest(prompt="x", **fields), key, None)
    assert caught.value.status_code == status


def test_pool_cooldown_does_not_refuse_the_factory(no_worker):
    _account(video_cooldown_until=int(time.time()) + 9999)
    assert asyncio.run(app.create_video(_video(image=PNG), "key-cool", None))["status"] == "queued"
    lease = app.ACCOUNT_POOL.acquire(account_id="acc-1", kind="video", respect_video_cooldown=True, timeout=1)
    assert lease["id"] == "acc-1"


def test_agreed_rest_keeps_its_wording_and_time():
    until = int(time.time()) + 3600
    _account(espera_ate=until)
    with pytest.raises(app.MuseGenerationError) as caught:
        app.ACCOUNT_POOL.acquire(account_id="acc-1", kind="video", respect_video_cooldown=True, timeout=1)
    assert re.search(r"账号[^\n。]{0,8}限额冷却", str(caught.value))
    assert re.search(r"预计\s*(\d{10})", str(caught.value)).group(1) == str(until)


# ------------------------------------------------------------------ nada é gasto duas vezes
def test_request_identity_did_not_change_with_the_update():
    identity = app._video_request_identity(_video(image=PNG))
    assert "seconds" not in identity and "video_mode" not in identity
    assert app._video_request_identity(_video(image=PNG, video_mode="edit"))["video_mode"] == "edit"


@pytest.mark.parametrize("failure", [
    engine_module.MuseServiceBusyError("Muse 媒体服务暂时不可用（上游过载/503）"),
    engine_module.MuseQuotaExhaustedError("账号视频/媒体额度已耗尽: x"),
    engine_module.MuseDeliveryError("提示词未成功送达后端（Still sending / Delivery not confirmed）"),
    engine_module.MuseGenerationError("等待生成超时"),
])
def test_managed_request_is_sent_once_and_never_waits(monkeypatch, failure):
    account = _account()
    calls = []
    monkeypatch.setattr(app, "engine", SimpleNamespace(
        start=lambda: None, reset_thread=lambda: None, close_current_page=lambda: None,
        generate=lambda *a, **k: calls.append(1) or (_ for _ in ()).throw(failure)))
    monkeypatch.setattr(app, "_renew_and_persist", lambda *a, **k: None)
    monkeypatch.setattr(app.time, "sleep", lambda s: pytest.fail(f"slept {s}s holding the account"))
    with pytest.raises(type(failure)):
        app._run_generation("p", "video", 600, account_id="acc-1", retry_failed=False)
    assert calls == [1]
    assert not account.get("video_cooldown_until")
    assert account["ok"] is True and "任务异常" in account["note"]


# ------------------------------------------------------------------ textos que a Fábrica lê
@pytest.mark.parametrize("error,expected", [
    (engine_module.MuseQuotaExhaustedError("视频周额度已耗尽（恢复时间未知）: 本周的视频额度用完"), "weekly video generation limit"),
    (engine_module.MuseQuotaExhaustedError("账号视频/媒体额度已耗尽: 额度恢复后自动生成"), "24 小时视频生成上限"),
    (engine_module.MuseGenerationError("模型宣称成品已生成但超过 120 秒未出现媒体附件，终止等待并重试: ok"), "delivery not confirmed"),
    (engine_module.MuseGenerationError("单账号返回异常或触发风控拦截（已切换账号重试）: x"), "delivery not confirmed"),
])
def test_new_errors_carry_a_label_the_factory_knows(error, expected):
    text = app._managed_error_text(error)
    assert text.startswith(str(error)) and expected in text


def test_credit_exhaustion_is_not_relabelled_as_a_daily_limit():
    text = "账号视频/媒体额度已耗尽: You are out of credits"
    assert app._managed_error_text(engine_module.MuseQuotaExhaustedError(text)) == text


def test_rest_notes_do_not_look_like_a_broken_account():
    _account(note="⏳ 视频7天额度冷却至 01-02 10:00")
    app.store.accounts.append({"id": "bad", "enabled": True, "ok": False, "note": "⏳ x", "cookies": {}})
    notes = {a["id"]: a["note"] for a in app.list_accounts(None)["accounts"]}
    assert notes["acc-1"].startswith("任务异常: ⏳") and notes["bad"] == "⏳ x"
