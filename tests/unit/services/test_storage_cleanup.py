import pytest
from unittest.mock import patch

from services.post_service import cloudinary_asset_from_resource, collect_cloudinary_assets, enqueue_asset_cleanup
from services.jobs import storage_jobs


@pytest.mark.parametrize("url,expected", [
    ("https://res.cloudinary.com/demo/image/upload/v1699/folder/pic.png?x=1", ("folder/pic", "image")),
    ("https://res.cloudinary.com/demo/image/upload/c_fill,w_100/v12/a/b.jpg", ("a/b", "image")),
    ("https://res.cloudinary.com/demo/video/upload/v2/clip.mp4", ("clip", "video")),
    ("https://res.cloudinary.com/demo/raw/upload/v3/docs/notes.pdf", ("docs/notes.pdf", "raw")),
    ("https://res.cloudinary.com/demo/image/upload/noversion.png", ("noversion", "image")),
])
def test_asset_parsing(url, expected):
    asset = cloudinary_asset_from_resource({"url": url})
    assert (asset["public_id"], asset["resource_type"]) == expected


@pytest.mark.parametrize("res", [{"url": "/static/x.png"}, {"url": "https://evil.com/image/upload/v1/a.png"},
                                 {"url": None}, {}, "garbage", None])
def test_non_cloudinary_resources_ignored(res):
    assert cloudinary_asset_from_resource(res) is None


def test_collect_dedupes():
    r = [{"url": "https://res.cloudinary.com/d/image/upload/v1/a.png"}]
    assert len(collect_cloudinary_assets([r, r, None])) == 1


def test_enqueue_falls_back_to_inline_when_queue_unavailable():
    assets = [{"public_id": "a", "resource_type": "image"}]
    with patch("services.job_queue.maintenance_queue.enqueue", side_effect=ConnectionError("redis down")), \
         patch("services.jobs.storage_jobs.delete_storage_assets_job") as job:
        enqueue_asset_cleanup(assets)
    job.assert_called_once_with(assets)


def test_enqueue_never_raises_even_if_inline_fails():
    with patch("services.job_queue.maintenance_queue.enqueue", side_effect=ConnectionError), \
         patch("services.jobs.storage_jobs.delete_storage_assets_job", side_effect=RuntimeError("boom")):
        enqueue_asset_cleanup([{"public_id": "a", "resource_type": "image"}])


def test_job_treats_missing_asset_as_success_and_raises_on_real_failure():
    with patch("services.storage.cloudinary_storage.delete_file") as df:
        df.return_value = {"success": False, "error": "Resource not found"}
        assert storage_jobs.delete_storage_assets_job([{"public_id": "a", "resource_type": "image"}]) == 1
        df.return_value = {"success": False, "error": "rate limited"}
        with pytest.raises(RuntimeError):
            storage_jobs.delete_storage_assets_job([{"public_id": "a", "resource_type": "image"}])
