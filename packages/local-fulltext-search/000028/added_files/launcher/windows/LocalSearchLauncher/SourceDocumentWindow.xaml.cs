/**
 * 追加の検索対象で開いた文書（Outlook のメール・OneNote のページ）を出す画面。
 *
 * 【仕様】
 * - 題名・詳しい情報（場所・更新・ID・差出人など）・本文を読み取り専用で出す。本文はコピーできる。
 * - リンク（OneNote）があれば「OneNote で開く」で外のアプリを開く。
 * - ランチャーとは別のウィンドウ（ランチャーを隠しても残る）。Esc か「閉じる」で閉じる。
 **/
using System.Diagnostics;
using System.Windows;
using System.Windows.Input;

namespace LocalSearchLauncher;

public partial class SourceDocumentWindow : Window
{
    private readonly string _url;

    internal SourceDocumentWindow(SearchSourceDocument document, string sourceLabel)
    {
        InitializeComponent();
        Title = $"{sourceLabel}: {document.Title}";
        TitleText.Text = document.Title;
        DetailText.Text = document.Detail;
        DetailText.Visibility = string.IsNullOrWhiteSpace(document.Detail) ? Visibility.Collapsed : Visibility.Visible;
        BodyText.Text = document.Body;
        _url = document.Url ?? "";
        if (_url.Length > 0)
        {
            OpenLinkButton.Content = SearchSources.OpenLinkLabel(_url, sourceLabel);
            OpenLinkButton.Visibility = Visibility.Visible;
        }
    }

    private void OpenLink_Click(object sender, RoutedEventArgs e)
    {
        try { Process.Start(new ProcessStartInfo(_url) { UseShellExecute = true }); }
        catch (Exception error) { MessageBox.Show(this, error.Message, "開けません", MessageBoxButton.OK, MessageBoxImage.Warning); }
    }

    private void Copy_Click(object sender, RoutedEventArgs e)
    {
        try { Clipboard.SetText(BodyText.Text); CopyButton.Content = "コピーしました"; }
        catch (Exception error) { MessageBox.Show(this, error.Message, "コピーできません", MessageBoxButton.OK, MessageBoxImage.Warning); }
    }

    private void Close_Click(object sender, RoutedEventArgs e) => Close();

    private void Window_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape) { e.Handled = true; Close(); }
    }
}
