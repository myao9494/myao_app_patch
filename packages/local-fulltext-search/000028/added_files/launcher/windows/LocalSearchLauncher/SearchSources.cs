/**
 * Windows WPF ランチャーの、追加の検索対象（Outlook・OneNote・Everything など）。docs/search_sources_spec.md
 *
 * 【仕様】
 * - 対象の一覧・チェック（最後の選択）は検索アプリの GET /api/search-sources が持つ。Web 画面と同じ設定（PC ごと）を使う。
 *   既定は全部チェック。使えない対象（DB が無い・Everything に届かない）は灰色で選べず、理由をツールチップに出す。
 * - 検索のたびに、使えてチェックした対象へ問い合わせ、通常の結果のあとに対象ごとの段（Section）で並べる。
 *   段は同じ一覧（ListBox）の中のグループなので、↑↓・Enter はそのまま全部の結果をたどる。
 * - 開き方: path（Everything）はローカルのファイルと同じ結果にする（保存場所・フォルダ・パスのコピーも使える）。
 *   text（Outlook・OneNote）は本文の画面（SourceDocumentWindow）で開く。パスのコピー・保存場所は出さない。
 * - 一覧や結果が読めなければ、対象なし・その段だけ失敗として扱い、通常の検索は止めない。
 **/
using System.IO;
using System.Text.Json;

namespace LocalSearchLauncher;

internal sealed record SearchSourceInfo(string Id, string Label, string ResultTitle, string Opens, bool Available, string Reason, bool Checked);

internal sealed record SearchSourceListResponse(bool WebVisible, List<SearchSourceInfo> Sources);

internal sealed record SearchSourceHit(string Ref, string Title, string Place, string UpdatedAt, string Snippet, string Badge);

internal sealed record SearchSourceSearchResponse(List<SearchSourceHit> Items, bool HasMore);

internal sealed record SearchSourceDocument(string Kind, string Title, string Detail, string Body, string Url, string Path);

internal static class SearchSources
{
    /// <summary>通常の検索結果の段の見出し。</summary>
    public const string MainSection = "ローカル・Web";
    private const string FolderBadge = "フォルダ";

    public static List<SearchSourceInfo> ParseList(string json)
    {
        try
        {
            var response = JsonSerializer.Deserialize<SearchSourceListResponse>(json, LauncherApiClient.JsonOptions);
            return response?.Sources?.Where(source => !string.IsNullOrWhiteSpace(source.Id)).ToList() ?? [];
        }
        catch (JsonException) { return []; }
    }

    public static SearchSourceSearchResponse ParseHits(string json) =>
        JsonSerializer.Deserialize<SearchSourceSearchResponse>(json, LauncherApiClient.JsonOptions) is { } response
            ? response with { Items = response.Items ?? [] }
            : new SearchSourceSearchResponse([], false);

    public static SearchSourceDocument ParseDocument(string json) =>
        JsonSerializer.Deserialize<SearchSourceDocument>(json, LauncherApiClient.JsonOptions) ?? new SearchSourceDocument("text", "", "", "", "", "");

    /// <summary>検索する対象（使えて、チェックしたもの）の ID。最後の選択として保存する値でもある。</summary>
    public static IReadOnlyList<string> CheckedIds(IEnumerable<SearchSourceInfo> sources) =>
        sources.Where(source => source.Available && source.Checked).Select(source => source.Id).ToList();

    /// <summary>外したものとして保存する対象（使えて、外したもの）。使えない対象は送らず、前のチェックのまま残す。</summary>
    public static IReadOnlyList<string> UncheckedIds(IEnumerable<SearchSourceInfo> sources) =>
        sources.Where(source => source.Available && !source.Checked).Select(source => source.Id).ToList();

    /// <summary>チェックを変えた一覧を返す。使えない対象は変えない。</summary>
    public static List<SearchSourceInfo> Toggle(IEnumerable<SearchSourceInfo> sources, string id, bool isChecked) =>
        sources.Select(source => source.Id == id && source.Available ? source with { Checked = isChecked } : source).ToList();

    public static string SearchPath(string id, string query, int limit) =>
        $"api/search-sources/{Uri.EscapeDataString(id)}/search?q={Uri.EscapeDataString(query)}&limit={limit}";

    public static string OpenPath(string id, string reference) =>
        $"api/search-sources/{Uri.EscapeDataString(id)}/open?ref={Uri.EscapeDataString(reference)}";

    /// <summary>対象の検索結果を、一覧に並べる結果へ変える。</summary>
    public static List<SearchItem> ToItems(SearchSourceInfo source, SearchSourceSearchResponse response)
    {
        var section = response.HasMore ? $"{source.ResultTitle}（続きあり）" : source.ResultTitle;
        return response.Items.Select(hit => source.Opens == "path" ? PathItem(section, hit) : TextItem(source, section, hit)).ToList();
    }

    private static SearchItem PathItem(string section, SearchSourceHit hit)
    {
        var isFolder = hit.Badge == FolderBadge;
        var meta = string.Join(" ・ ", new[] { hit.UpdatedAt, hit.Snippet }.Where(text => !string.IsNullOrWhiteSpace(text)));
        return new SearchItem(0, isFolder ? "folder" : "file", "local", hit.Place, hit.Title, hit.Ref,
            isFolder ? "" : Path.GetExtension(hit.Title), meta, null, Section: section);
    }

    private static SearchItem TextItem(SearchSourceInfo source, string section, SearchSourceHit hit)
    {
        var place = string.Join(" ・ ", new[] { hit.Place, hit.UpdatedAt }.Where(text => !string.IsNullOrWhiteSpace(text)));
        return new SearchItem(0, "file", "extra", "", hit.Title, place, "", hit.Snippet, null,
            Section: section, ExtraSourceId: source.Id, ExtraSourceLabel: source.Label, ExtraRef: hit.Ref, Badge: hit.Badge,
            IconName: source.Id == "outlook" ? "email" : "txt");
    }

    /// <summary>通常の結果を先に、続けて対象ごとの段を並べる。</summary>
    public static List<SearchItem> Combine(IEnumerable<SearchItem> mainItems, IEnumerable<IEnumerable<SearchItem>> sourceSections) =>
        mainItems.Select(item => item with { Section = MainSection }).Concat(sourceSections.SelectMany(items => items)).ToList();

    public static string OpenLinkLabel(string url, string sourceLabel) =>
        url.StartsWith("onenote:", StringComparison.OrdinalIgnoreCase) ? "OneNote で開く" : $"{sourceLabel} で開く";

    /// <summary>状態欄に添える、対象ごとの件数（失敗したら理由）。</summary>
    public static string StatusSuffix(IEnumerable<(string Label, int Count, string Error)> results) =>
        string.Concat(results.Select(result => string.IsNullOrEmpty(result.Error)
            ? $"　{result.Label} {result.Count} 件"
            : $"　{result.Label}: {result.Error}"));
}
