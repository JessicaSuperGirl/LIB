// 检索请求辅助：优先走内置 /proxy/（带鉴权），失败自动回退公共 CORS 代理
async function fetchSearchJson(targetUrl, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = typeof fetchViaProxy === 'function'
            ? await fetchViaProxy(targetUrl, {
                headers: { Accept: 'application/json' },
                signal: controller.signal
            })
            : await fetch(
                (window.ProxyAuth && typeof window.ProxyAuth.addAuthToProxyUrl === 'function')
                    ? await window.ProxyAuth.addAuthToProxyUrl(PROXY_URL + encodeURIComponent(targetUrl))
                    : PROXY_URL + encodeURIComponent(targetUrl),
                { headers: { Accept: 'application/json' }, signal: controller.signal }
            );
        if (!res.ok) return null;
        return await res.json();
    } catch (e) {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

// 过滤源站无视搜索词返回的无关全库条目
function filterRelevantResults(list, query, total) {
    if (!Array.isArray(list) || list.length === 0) return [];
    const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return list;
    if (Number(total) > 5000) {
        return list.filter(item => {
            const hay = `${item.vod_name || ''} ${item.vod_sub || ''} ${item.vod_actor || ''}`.toLowerCase();
            return tokens.every(t => hay.includes(t));
        });
    }
    return list;
}

async function searchByAPIAndKeyWord(apiId, query) {
    try {
        let apiUrl, apiName, apiBaseUrl;

        if (apiId.startsWith('custom_')) {
            const customIndex = apiId.replace('custom_', '');
            const customApi = getCustomApiInfo(customIndex);
            if (!customApi) return [];
            apiBaseUrl = customApi.url;
            apiUrl = apiBaseUrl + API_CONFIG.search.path + encodeURIComponent(query);
            apiName = customApi.name;
        } else {
            if (!API_SITES[apiId]) return [];
            apiBaseUrl = API_SITES[apiId].api;
            apiUrl = apiBaseUrl + API_CONFIG.search.path + encodeURIComponent(query);
            apiName = typeof getSourceDisplayName === 'function' ? getSourceDisplayName(apiId) : API_SITES[apiId].name;
        }

        const data = await fetchSearchJson(apiUrl, 10000);
        if (!data || !Array.isArray(data.list) || data.list.length === 0) {
            return [];
        }

        const customUrl = apiId.startsWith('custom_')
            ? getCustomApiInfo(apiId.replace('custom_', ''))?.url
            : undefined;

        const mapItems = (list) => filterRelevantResults(list, query, data.total).map(item => ({
            ...item,
            source_name: apiName,
            source_code: apiId,
            api_url: customUrl
        }));

        const results = mapItems(data.list);

        // 若源站疑似无视 wd 返回全库（total > 5000），不再翻页浪费请求
        if (Number(data.total) > 5000) {
            return results;
        }

        const pageCount = Number(data.pagecount) || 1;
        const maxPages = Math.min(API_CONFIG.search.maxPages || 3, 5);
        const pagesToFetch = Math.min(pageCount - 1, maxPages - 1);

        if (pagesToFetch > 0) {
            const pagePromises = [];
            for (let page = 2; page <= pagesToFetch + 1; page++) {
                const pageUrl = apiBaseUrl + API_CONFIG.search.pagePath
                    .replace('{query}', encodeURIComponent(query))
                    .replace('{page}', page);
                pagePromises.push(
                    fetchSearchJson(pageUrl, 8000).then(pageData => {
                        if (!pageData || !Array.isArray(pageData.list)) return [];
                        return mapItems(pageData.list);
                    })
                );
            }
            const extraPages = await Promise.all(pagePromises);
            extraPages.forEach(list => {
                if (list.length > 0) results.push(...list);
            });
        }

        return results;
    } catch (error) {
        console.warn(`API ${apiId} 搜索失败:`, error);
        return [];
    }
}
