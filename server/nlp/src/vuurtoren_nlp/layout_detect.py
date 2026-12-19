"""The page layout detector: PP-DocLayoutV4 on ONNX Runtime finds the regions of a scanned page.

The model is PaddlePaddle's own ONNX export (``scan_models.LAYOUT``). :func:`detect` prepares
the photo and reads the model's output the way PaddleX 3.8 does for this model with its
ONNX Runtime engine (``LayoutDetection(model_name="PP-DocLayoutV4", engine="onnxruntime")``
in PaddleOCR 3.8, default settings): the page in RGB resized to 800x800 with OpenCV's bicubic
interpolation, times 1/255, CHW. The postprocess (from :func:`postprocess` to the end of this
file) is ported from PaddleX 3.8 (``paddlex/inference/models/layout_analysis/processors.py`` and
``utils.py``), under the Apache License 2.0 (``LICENSES/Apache-2.0.txt``); its notice is above
that part. It is kept to the settings that run uses: score over 0.5, reading
order from the model's order logits, an image box over most of the page dropped, boxes sorted in
reading order and cut to the page, then PaddleX's overlap filter (reference boxes and boxes
under 6 pixels go; of two boxes whose quads overlap by more than 0.7 of the smaller one, the
smaller goes, unless one is an image, table, seal or chart and the other is not a table).
Layout NMS, unclipping, box merging and formula splitting are off in that run, so they are not
here. On the nine reference pages this gives the regions of the PaddleOCR run.

A session that fails to build is not built again: :func:`layout_error` gives the exception type,
``/health`` shows it, and :func:`available` is false from then on.

``$VUURTOREN_LAYOUT=rules`` (any case, spaces ignored) switches the detector off; the scan then
keeps its rules.
"""

from __future__ import annotations

import importlib.util
import os
import threading
from collections import defaultdict
from dataclasses import dataclass
from typing import Any

import numpy as np
from PIL import Image

from vuurtoren_nlp import scan_models, scan_read

NAME = "pp-doclayoutv4"
"""The detector's name in a scanned page's ``layout``."""

DROP = {"header", "footer", "number", "header_image", "footer_image"}
"""Page furniture: running heads, footers and page numbers are left out of the text."""
HEADING = {"doc_title": "title", "paragraph_title": "heading"}
MARK = {"figure_title": "caption", "vision_footnote": "footnote", "aside_text": "aside"}

SIZE = 800
"""The model's input is SIZE x SIZE (``Resize`` in the model's ``inference.yml``)."""
THRESHOLD = 0.5
"""A box is kept when its score is over this (``draw_threshold`` in ``inference.yml``)."""
OVERLAP = 0.7
"""Of two boxes that overlap by more than this share of the smaller one, the smaller goes."""
MIN_SIDE = 6
"""A box narrower or lower than this many pixels goes."""


@dataclass(frozen=True)
class Region:
    """A region the detector found, as fractions of the page's width and height."""

    label: str
    score: float
    x0: float
    y0: float
    x1: float
    y1: float


_session: Any = None
_labels: list[str] | None = None
_build_error: str | None = None
_build_lock = threading.Lock()


def _runtime_installed() -> bool:
    """ONNX Runtime comes with the ``ocr`` extra."""
    return importlib.util.find_spec("onnxruntime") is not None


def available() -> bool:
    """True when ONNX Runtime is installed, the model files are fetched, the session has not
    failed to build and the detector is not switched off with ``$VUURTOREN_LAYOUT=rules``."""
    rules = os.environ.get("VUURTOREN_LAYOUT", "").strip().lower() == "rules"
    if rules or _build_error is not None:
        return False
    return _runtime_installed() and scan_models.layout_present()


def ready() -> bool:
    """True when the detector is :func:`available` and its session builds (now or before). A
    corrupt model file is found here, at the first page that needs the detector."""
    if not available():
        return False
    try:
        _build()
    except RuntimeError:
        return False
    return True


def layout_error() -> str | None:
    """Why the detector's session failed to build, or None when it built (or wasn't asked)."""
    return _build_error


def read_labels() -> list[str]:
    """The model's class names, from ``label_list`` in its ``inference.yml``. Raises when a name
    the scan uses (:data:`DROP`, :data:`HEADING`, :data:`MARK`) is not one of them."""
    import yaml

    path = scan_models.layout_dir() / scan_models.LAYOUT_LABELS
    names = yaml.safe_load(path.read_text(encoding="utf-8")).get("label_list")
    if not isinstance(names, list) or not all(isinstance(n, str) for n in names):
        raise ValueError(f"{path} has no list of class names")
    missing = sorted((DROP | set(HEADING) | set(MARK)) - set(names))
    if missing:
        raise ValueError(f"{path} lacks the classes {', '.join(missing)}")
    return names


def _new_session() -> Any:
    import onnxruntime as ort

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = scan_read._threads()
    opts.inter_op_num_threads = 1
    opts.log_severity_level = 3  # the export has unused weights ORT warns about
    path = scan_models.layout_dir() / scan_models.LAYOUT_ONNX
    return ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])


def _build() -> tuple[Any, list[str]]:
    """The process's one session and the class names, built on first use. Raises
    ``RuntimeError`` when the build failed, now or before."""
    global _session, _labels, _build_error
    if _session is None:
        with _build_lock:
            if _session is None and _build_error is None:
                try:
                    _labels = read_labels()
                    _session = _new_session()
                except Exception as e:  # a broken file or runtime: the scan keeps its rules
                    # The text often holds the model's absolute path; /health shows only the type.
                    _build_error = f"{type(e).__name__}: the model could not be loaded"
            if _session is None:
                raise RuntimeError(f"layout detector unavailable: {_build_error}")
    assert _labels is not None
    return _session, _labels


def detect(img: Image.Image) -> list[Region]:
    """The regions of the page, in the detector's reading order."""
    session, labels = _build()
    import cv2

    rgb = np.asarray(img.convert("RGB"))
    h, w = rgb.shape[:2]
    x = cv2.resize(rgb, (SIZE, SIZE), interpolation=cv2.INTER_CUBIC).astype(np.float32)
    x *= np.float32(1 / 255)
    feeds = {
        "im_shape": np.array([[SIZE, SIZE]], dtype=np.float32),
        "image": np.ascontiguousarray(x.transpose(2, 0, 1)[None]),
        "scale_factor": np.array([[SIZE / h, SIZE / w]], dtype=np.float32),
    }
    with scan_read._run_lock:
        rows, count, qi, rel, roor = session.run(None, feeds)[:5]
    n = int(count[0])
    return postprocess(rows[:n], qi[0, :n], rel[0], roor[0], labels, (w, h))


# The rest of this file is ported from PaddleX 3.8,
# paddlex/inference/models/layout_analysis/processors.py and utils.py, under this notice:
#
# Copyright (c) 2024 PaddlePaddle Authors. All Rights Reserved.
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#    http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
#
# Modified by the Vuurtoren contributors: only the path PP-DocLayoutV4 takes with PaddleOCR's
# default settings is kept (no layout NMS, unclipping, box merging, masks or formula
# splitting), the steps are merged into postprocess() and _filter_overlaps(), boxes are
# returned as Region fractions, and names and comments are changed.


def postprocess(
    rows: np.ndarray,
    qi: np.ndarray,
    rel_logits: np.ndarray,
    roor_logits: np.ndarray,
    labels: list[str],
    size: tuple[int, int],
) -> list[Region]:
    """The regions in the model's output for one page of ``size`` (width, height) pixels.

    ``rows`` is [N, 10]: class, score and the box's four corners in page pixels. ``qi`` is the
    query of each row and ``rel_logits`` and ``roor_logits`` the [Q, Q] order logits over all
    queries.
    """
    w, h = size
    if len(rows) == 0:
        return []
    rows = np.asarray(rows, dtype=np.float32)
    corners = rows[:, 2:10].reshape(-1, 4, 2)
    boxes = np.column_stack([rows[:, :2], corners.min(axis=1), corners.max(axis=1)])
    quads = rows[:, 2:10]
    boxes[:, 2:6] = np.round(boxes[:, 2:6]).astype(int)

    keep = np.flatnonzero((boxes[:, 1] > THRESHOLD) & (boxes[:, 0] > -1))
    if len(keep) == 0:
        return []
    boxes = boxes[keep]
    order = reading_order(np.asarray(qi)[keep], rel_logits, roor_logits)
    boxes = np.column_stack([boxes, order.astype(boxes.dtype)])

    # An image box over nearly the whole page goes, unless it is the only box.
    if len(boxes) > 1 and "image" in labels:
        is_image = boxes[:, 0] == labels.index("image")
        areas = np.array([_shoelace(quads[i]) for i in keep[is_image]])
        is_large = np.zeros(len(boxes), dtype=bool)
        is_large[is_image] = areas > (0.82 if w > h else 0.93) * w * h
        if not is_large.all():
            boxes, keep = boxes[~is_large], keep[~is_large]

    if boxes.size == 0:
        return []
    by_order = np.argsort(boxes[:, 6])
    boxes, keep = boxes[by_order, :6], keep[by_order]

    found = []
    for box, i in zip(boxes, keep, strict=True):
        x0, y0 = int(max(0, box[2])), int(max(0, box[3]))
        x1, y1 = int(min(w, box[4])), int(min(h, box[5]))
        if x1 <= x0 or y1 <= y0:
            continue
        found.append((labels[int(box[0])], float(box[1]), (x0, y0, x1, y1), quads[i]))

    return [
        Region(label, score, x0 / w, y0 / h, x1 / w, y1 / h)
        for label, score, (x0, y0, x1, y1), _ in _filter_overlaps(found)
    ]


def _shoelace(quad: np.ndarray) -> float:
    pts = quad.reshape(4, 2)
    area = 0.0
    for i in range(4):
        j = (i + 1) % 4
        area += pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1]
    return abs(area) / 2.0


def _filter_overlaps(
    found: list[tuple[str, float, tuple[int, int, int, int], np.ndarray]],
) -> list[tuple[str, float, tuple[int, int, int, int], np.ndarray]]:
    """PaddleX's ``filter_boxes`` on the corners the model predicts."""
    from shapely.geometry import Polygon

    boxes = [b for b in found if b[0] != "reference"]
    if not boxes:
        return []
    points = np.array([b[3] for b in boxes], dtype=np.float64).reshape(-1, 4, 2)
    polygons = []
    for p in points:
        poly = Polygon(p)
        polygons.append(poly if poly.is_valid else poly.buffer(0))
    poly_areas = np.array([p.area for p in polygons])
    extents = np.concatenate([points.min(axis=1), points.max(axis=1)], axis=1)
    # Python floats, as PaddleX reads the corners back from a list.
    areas = [_shoelace(np.asarray(b[3], dtype=np.float64)) for b in boxes]

    def overlap(i: int, j: int) -> float:
        small = min(poly_areas[i], poly_areas[j])
        if small <= 0:
            return 0.0
        a, b = extents[i], extents[j]
        if a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1]:
            return 0.0
        return polygons[i].intersection(polygons[j]).area / small

    dropped: set[int] = set()
    for i in range(len(boxes)):
        x0, y0, x1, y1 = boxes[i][2]
        if x1 - x0 < MIN_SIDE or y1 - y0 < MIN_SIDE:
            dropped.add(i)
        for j in range(i + 1, len(boxes)):
            if i in dropped or j in dropped:
                continue
            ratio = overlap(i, j)
            pair = {boxes[i][0], boxes[j][0]}
            if "inline_formula" in pair and ratio > 0.5:
                if boxes[i][0] == "inline_formula":
                    dropped.add(i)
                if boxes[j][0] == "inline_formula":
                    dropped.add(j)
                continue
            if ratio > OVERLAP:
                if (
                    pair & {"image", "table", "seal", "chart"}
                    and len(pair) > 1
                    and ("table" not in pair or pair <= {"table", "image", "seal", "chart"})
                ):
                    continue
                dropped.add(j if areas[i] >= areas[j] else i)
    return [b for k, b in enumerate(boxes) if k not in dropped]


# Reading order: PaddleX's ``compute_reading_order``. An edge i -> j for each positive order
# logit, cycles broken at their weakest edge, each connected group sorted topologically (ties go
# to the box the relative logits put first), the groups sorted by their mean vote.


def reading_order(qi: np.ndarray, rel_logits: np.ndarray, roor_logits: np.ndarray) -> np.ndarray:
    """The 0-based reading rank of each kept box; a query kept under two labels gets one rank."""
    if len(qi) <= 1:
        return np.zeros(len(qi), dtype=np.int64)
    unique, inverse = np.unique(qi, return_inverse=True)
    roor = np.asarray(roor_logits)[unique][:, unique]
    rel = np.asarray(rel_logits)[unique][:, unique]
    return _order_one_page(roor, rel)[inverse]


def _order_one_page(roor: np.ndarray, rel: np.ndarray) -> np.ndarray:
    n = roor.shape[0]
    candidates = roor > 0
    np.fill_diagonal(candidates, False)
    edges = {
        (int(i), int(j)): float(roor[i, j]) for i, j in zip(*np.nonzero(candidates), strict=True)
    }
    dag = _remove_cycles(n, edges)
    components = _components(n, dag)

    # A numerically stable sigmoid: masked logits reach +-1e4.
    e = np.exp(-np.abs(rel))
    scores = np.where(rel >= 0, 1.0 / (1.0 + e), e / (1.0 + e))
    np.fill_diagonal(scores, 0.0)
    votes = np.sum(scores, axis=0)

    sequences = {}
    for ci, comp in enumerate(components):
        if len(comp) == 1:
            sequences[ci] = list(comp)
            continue
        members = set(comp)
        ordered = sorted(comp)
        old2new = {old: new for new, old in enumerate(ordered)}
        local = [(old2new[u], old2new[v]) for u, v in dag if u in members and v in members]
        seq = _topological_sort(len(comp), local, scores[np.ix_(ordered, ordered)])
        sequences[ci] = [ordered[k] for k in seq]

    means = sorted(
        ((np.mean([votes[node] for node in comp]), ci) for ci, comp in enumerate(components)),
        key=lambda x: x[0],
    )
    pos = np.zeros(n, dtype=np.int64)
    rank = 0
    for _, ci in means:
        for node in sequences[ci]:
            pos[node] = rank
            rank += 1
    return pos


def _find_cycle(n: int, edges: dict[tuple[int, int], float]) -> list[int] | None:
    graph: dict[int, list[int]] = defaultdict(list)
    for i, j in edges:
        graph[i].append(j)
    visited = [False] * n
    on_stack = [False] * n

    def dfs(vertex: int, path: list[int]) -> list[int] | None:
        visited[vertex] = True
        on_stack[vertex] = True
        path.append(vertex)
        for nxt in graph[vertex]:
            if not visited[nxt]:
                found = dfs(nxt, path)
                if found is not None:
                    return found
            elif on_stack[nxt]:
                return path[path.index(nxt) :]
        path.pop()
        on_stack[vertex] = False
        return None

    for node in range(n):
        if not visited[node]:
            cycle = dfs(node, [])
            if cycle:
                return cycle
    return None


def _remove_cycles(n: int, edges: dict[tuple[int, int], float]) -> list[tuple[int, int]]:
    edges = dict(edges)
    while (cycle := _find_cycle(n, edges)) is not None:
        weakest, weakest_conf = None, 1e8
        for i, j in zip(cycle, cycle[1:] + cycle[:1], strict=True):
            if (i, j) in edges and edges[(i, j)] < weakest_conf:
                weakest, weakest_conf = (i, j), edges[(i, j)]
        if weakest is not None:
            del edges[weakest]
    return list(edges)


def _topological_sort(n: int, edges: list[tuple[int, int]], rel: np.ndarray) -> list[int]:
    in_degree = [0] * n
    graph: dict[int, list[int]] = defaultdict(list)
    for i, j in edges:
        graph[i].append(j)
        in_degree[j] += 1
    ready = [i for i in range(n) if in_degree[i] == 0]
    result = []
    while ready:
        if len(ready) == 1:
            best = ready[0]
        else:
            best, best_score = None, -1.0
            for c in ready:
                score = sum(rel[c][o] for o in ready if o != c)
                if score > best_score or (score == best_score and (best is None or c < best)):
                    best, best_score = c, score
        assert best is not None
        ready.remove(best)
        result.append(best)
        for nxt in graph[best]:
            in_degree[nxt] -= 1
            if in_degree[nxt] == 0:
                ready.append(nxt)
    return result


def _components(n: int, edges: list[tuple[int, int]]) -> list[list[int]]:
    parent = list(range(n))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for i, j in edges:
        ri, rj = find(i), find(j)
        if ri != rj:
            parent[ri] = rj
    groups: dict[int, list[int]] = defaultdict(list)
    for i in range(n):
        groups[find(i)].append(i)
    return list(groups.values())
