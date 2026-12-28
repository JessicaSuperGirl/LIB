// 三层保守 HLS M3U8 广告分片过滤引擎（移植自 v2.24.6）
// 保留正片 DISCONTINUITY 时间轴与 EXT-X-KEY / EXT-X-MAP 解密头，避免音画错位
(function (root) {
    'use strict';

    var LEAD_AD_MAX_SECONDS = 90;
    var LEAD_AD_MAX_SEGMENTS = 20;
    var INTERSTITIAL_MAX_SECONDS = 30;
    var INTERSTITIAL_NEIGHBOR_MIN_SECONDS = 120;
    var AD_URL_PATTERN = /adjump|advert|\/ads?\//i;

    function isDisc(line) {
        return line.trim() === '#EXT-X-DISCONTINUITY';
    }

    function isSegment(line) {
        var t = line.trim();
        return t !== '' && !t.startsWith('#');
    }

    function isKeyOrMap(line) {
        var t = line.trim();
        return t.startsWith('#EXT-X-KEY') || t.startsWith('#EXT-X-MAP');
    }

    // 1. URL 特征中插/片头广告段：段内全部分片命中广告特征才整段移除
    function stripMarkedAdGroups(m3u8Content) {
        if (!m3u8Content) return '';
        var lines = m3u8Content.split('\n');
        var drop = new Array(lines.length).fill(false);
        var i = 0;

        while (i < lines.length) {
            if (!isDisc(lines[i])) {
                i += 1;
                continue;
            }
            var j = i + 1;
            var count = 0;
            var allAd = true;
            while (j < lines.length && !isDisc(lines[j])) {
                if (isSegment(lines[j])) {
                    count += 1;
                    if (!AD_URL_PATTERN.test(lines[j].trim())) {
                        allAd = false;
                    }
                }
                j += 1;
            }
            if (count > 0 && allAd) {
                drop[i] = true;
                for (var k = i + 1; k < j; k++) {
                    if (!isKeyOrMap(lines[k])) drop[k] = true;
                }
            }
            i = j;
        }

        if (!drop.some(Boolean)) return m3u8Content;
        return lines.filter(function (_, idx) { return !drop[idx]; }).join('\n');
    }

    function scanGroups(lines) {
        var discIdx = [];
        for (var i = 0; i < lines.length; i++) {
            if (isDisc(lines[i])) discIdx.push(i);
        }
        var groups = [];
        var bounds = [0].concat(discIdx, [lines.length]);
        for (var k = 0; k < bounds.length - 1; k++) {
            var start = k === 0 ? 0 : bounds[k] + 1;
            var end = bounds[k + 1];
            var seconds = 0;
            var count = 0;
            for (var idx = start; idx < end; idx++) {
                var m = lines[idx].trim().match(/^#EXTINF:([\d.]+)/);
                if (m) seconds += parseFloat(m[1]) || 0;
                else if (isSegment(lines[idx])) count += 1;
            }
            groups.push({ start: start, end: end, discLine: k === 0 ? -1 : bounds[k], seconds: seconds, count: count });
        }
        return groups;
    }

    // 2. 两长夹一短纯时长中插广告（≤30s 且前后邻段均 ≥120s）
    function stripInterstitialAdGroups(m3u8Content) {
        if (!m3u8Content) return '';
        var lines = m3u8Content.split('\n');
        var groups = scanGroups(lines);
        var drop = new Array(lines.length).fill(false);

        for (var k = 1; k < groups.length; k++) {
            var g = groups[k];
            var prev = groups[k - 1];
            var next = groups[k + 1];
            if (g.count === 0 || g.discLine < 0) continue;
            if (g.seconds <= 0 || g.seconds > INTERSTITIAL_MAX_SECONDS) continue;
            if (!prev || prev.seconds < INTERSTITIAL_NEIGHBOR_MIN_SECONDS) continue;
            if (!next || next.seconds < INTERSTITIAL_NEIGHBOR_MIN_SECONDS) continue;
            drop[g.discLine] = true;
            for (var i = g.start; i < g.end; i++) {
                if (!isKeyOrMap(lines[i])) drop[i] = true;
            }
        }

        if (!drop.some(Boolean)) return m3u8Content;
        return lines.filter(function (_, idx) { return !drop[idx]; }).join('\n');
    }

    // 3. 片头插入广告段（首分片前存在 DISCONTINUITY，≤90s 且 ≤20 片，排除等长多分组封装）
    function stripLeadAdGroup(m3u8Content) {
        if (!m3u8Content) return '';
        var lines = m3u8Content.split('\n');
        var discIdx = [];
        for (var i = 0; i < lines.length; i++) {
            if (isDisc(lines[i])) discIdx.push(i);
        }

        if (discIdx.length >= 4) {
            var groupSize = function (from, to) {
                var seg = 0;
                for (var k = from; k < to; k++) if (isSegment(lines[k])) seg += 1;
                return seg;
            };
            var leadSize = groupSize(discIdx[0] + 1, discIdx[1]);
            var others = [];
            for (var g = 1; g < discIdx.length; g++) {
                var endIdx = g + 1 < discIdx.length ? discIdx[g + 1] : lines.length;
                others.push(groupSize(discIdx[g] + 1, endIdx));
            }
            others.sort(function (a, b) { return a - b; });
            var median = others[Math.floor(others.length / 2)];
            if (Math.abs(leadSize - median) <= Math.max(3, median * 0.5)) {
                return m3u8Content;
            }
        }

        var firstDisc = discIdx[0];
        if (firstDisc === undefined) return m3u8Content;
        if (lines.slice(0, firstDisc).some(isSegment)) return m3u8Content;

        var nextDisc = discIdx.slice(1).find(function (idx) { return idx > firstDisc; });
        if (nextDisc === undefined) return m3u8Content;

        var seconds = 0;
        var count = 0;
        for (var idx = firstDisc + 1; idx < nextDisc; idx++) {
            var m = lines[idx].trim().match(/^#EXTINF:([\d.]+)/);
            if (m) seconds += parseFloat(m[1]) || 0;
            else if (isSegment(lines[idx])) count += 1;
        }
        if (count === 0 || count > LEAD_AD_MAX_SEGMENTS) return m3u8Content;
        if (seconds <= 0 || seconds > LEAD_AD_MAX_SECONDS) return m3u8Content;

        var kept = lines.filter(function (l, idx) {
            if (idx < firstDisc || idx >= nextDisc) return true;
            return isKeyOrMap(l);
        });
        return stripLeadingDisc(kept.join('\n'));
    }

    function stripLeadingDisc(content) {
        var lines = content.split('\n');
        var firstSeg = lines.findIndex(isSegment);
        if (firstSeg <= 0) return content;
        var kept = lines.filter(function (l, idx) {
            return !(idx < firstSeg && isDisc(l));
        });
        return kept.length === lines.length ? content : kept.join('\n');
    }

    function stripAdGroups(m3u8Content) {
        if (!m3u8Content) return '';
        return stripLeadingDisc(
            stripLeadAdGroup(
                stripInterstitialAdGroups(
                    stripMarkedAdGroups(m3u8Content)
                )
            )
        );
    }

    if (root) {
        root.stripAdGroups = stripAdGroups;
    }
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { stripAdGroups: stripAdGroups };
    }
})(typeof window !== 'undefined' ? window : globalThis);
