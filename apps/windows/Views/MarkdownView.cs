using Markdig;
using Markdig.Extensions.Tables;
using Markdig.Syntax;
using Markdig.Syntax.Inlines;
using Microsoft.UI;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Media;
using Windows.ApplicationModel.DataTransfer;

using Block = Markdig.Syntax.Block;

namespace Hermes.Views;

/// <summary>
/// Renders markdown as native WinUI elements: paragraphs, headings, lists, quotes, tables,
/// and fenced code with a copy button. Re-renders are coalesced so streaming stays smooth.
/// </summary>
public sealed class MarkdownView : UserControl
{
    private static readonly MarkdownPipeline Pipeline = new MarkdownPipelineBuilder().UseAdvancedExtensions().Build();

    public static readonly DependencyProperty MarkdownProperty = DependencyProperty.Register(
        nameof(Markdown), typeof(string), typeof(MarkdownView), new PropertyMetadata("", (d, _) => ((MarkdownView)d).Schedule()));

    public string Markdown
    {
        get => (string)GetValue(MarkdownProperty);
        set => SetValue(MarkdownProperty, value);
    }

    private readonly StackPanel _root = new() { Spacing = 14 };
    private bool _scheduled;

    // The source text of each rendered block, parallel to _root.Children: unchanged blocks are kept as they are.
    private readonly List<string> _sources = [];

    public MarkdownView()
    {
        Content = _root;
        HorizontalContentAlignment = HorizontalAlignment.Stretch;
    }

    private void Schedule()
    {
        // Measure historical rows with their content on the first layout. Deferring
        // each one separately made a long thread grow underneath the viewport.
        if (!IsLoaded)
        {
            Render();
            return;
        }
        if (_scheduled) return;
        _scheduled = true;
        DispatcherQueue.TryEnqueue(DispatcherQueuePriority.Low, () =>
        {
            _scheduled = false;
            Render();
        });
    }

    private static Brush Res(string key) => (Brush)Application.Current.Resources[key];

    private void Render()
    {
        var text = Markdown ?? "";
        var index = 0;
        foreach (var block in Markdig.Markdown.Parse(text, Pipeline))
        {
            var source = SourceKey(block, text);
            if (index < _sources.Count && _sources[index] == source)
            {
                index++;
                continue;
            }
            var element = RenderBlock(block) ?? new Border();
            if (index < _sources.Count)
            {
                _root.Children[index] = element;
                _sources[index] = source;
            }
            else
            {
                _root.Children.Add(element);
                _sources.Add(source);
            }
            index++;
        }
        while (_sources.Count > index)
        {
            _root.Children.RemoveAt(index);
            _sources.RemoveAt(index);
        }
    }

    /// <summary>
    /// Identity of a rendered block for change detection. For fenced code we key on
    /// info + body + closed state (not the raw span): the moment the closing fence
    /// arrives the element is rebuilt once (loading row → final view), but the
    /// fence line itself never re-triggers a rebuild — the preview is not re-created.
    /// </summary>
    private static string SourceKey(Block block, string text)
    {
        if (block is FencedCodeBlock f)
            return "\u0001" + (f.Info ?? "") + "\u0001" + (f.ClosingFencedCharCount > 0 ? "c" : "o") + "\u0001" + f.Lines.ToString();
        var start = Math.Min(block.Span.Start, text.Length);
        return text.Substring(start, Math.Min(block.Span.Length, text.Length - start));
    }

    private UIElement? RenderBlock(Block block)
    {
        switch (block)
        {
            case ParagraphBlock p:
                // A paragraph that is exactly one frange-media image/link renders as a media block.
                if (TryMediaInline(p.Inline, out var mediaLink) &&
                    Services.MediaRef.Parse(mediaLink.Url) is { } media)
                {
                    // A bare historical ref carries no params: the link's own label is the
                    // only place the filename survived.
                    media = media.WithLabelFallback(InlineText(mediaLink));
                    return MediaView.Create(media, media.Name);
                }
                return Text(p.Inline, 16);
            case HeadingBlock h:
            {
                var text = Text(h.Inline, h.Level <= 2 ? 22 : 18);
                text.FontWeight = FontWeights.SemiBold;
                text.Foreground = Res("HermesTextBright");
                return text;
            }
            case FencedCodeBlock or CodeBlock:
                return CodeBlockView((LeafBlock)block);
            case ListBlock list:
                return ListView(list);
            case QuoteBlock quote:
            {
                var inner = new StackPanel { Spacing = 10 };
                foreach (var child in quote) if (RenderBlock(child) is { } el) inner.Children.Add(el);
                return new Border
                {
                    BorderBrush = Res("HermesBorderStrong"),
                    BorderThickness = new Thickness(2, 0, 0, 0),
                    Padding = new Thickness(14, 0, 0, 0),
                    Child = inner,
                    Opacity = 0.85,
                };
            }
            case Table table:
                return TableView(table);
            case ThematicBreakBlock:
                return new Border { Height = 1, Background = Res("HermesBorder"), Margin = new Thickness(0, 4, 0, 4) };
            case HtmlBlock html:
                return new TextBlock { Text = html.Lines.ToString(), FontFamily = Ui.Sans, FontSize = 14, TextWrapping = TextWrapping.Wrap, Foreground = Res("HermesTextDim"), IsTextSelectionEnabled = true };
            case ContainerBlock container:
            {
                var inner = new StackPanel { Spacing = 10 };
                foreach (var child in container) if (RenderBlock(child) is { } el) inner.Children.Add(el);
                return inner;
            }
            default:
                return null;
        }
    }

    private TextBlock Text(ContainerInline? inline, double size)
    {
        var text = new TextBlock
        {
            FontFamily = Ui.Sans,
            FontSize = size,
            LineHeight = size * 1.55,
            TextWrapping = TextWrapping.Wrap,
            IsTextSelectionEnabled = true,
            Foreground = Res("HermesText"),
        };
        if (inline is not null) AddInlines(text.Inlines, inline, bold: false, italic: false, strike: false);
        return text;
    }

    private void AddInlines(InlineCollection target, ContainerInline container, bool bold, bool italic, bool strike)
    {
        foreach (var inline in container)
        {
            switch (inline)
            {
                case LiteralInline lit:
                    target.Add(Styled(new Run { Text = lit.Content.ToString() }, bold, italic, strike));
                    break;
                case CodeInline code:
                    target.Add(new Run
                    {
                        Text = code.Content,
                        FontFamily = new FontFamily("Cascadia Mono, Consolas"),
                        FontSize = 15,
                        Foreground = Res("HermesTextBright"),
                    });
                    break;
                case LineBreakInline:
                    target.Add(new LineBreak());
                    break;
                case EmphasisInline emphasis:
                {
                    var strong = emphasis.DelimiterCount >= 2 && emphasis.DelimiterChar != '~';
                    var struck = emphasis.DelimiterChar == '~';
                    AddInlines(target, emphasis, bold || strong, italic || (!strong && !struck), strike || struck);
                    break;
                }
                case LinkInline link:
                {
                    if (link.Url?.StartsWith("frange-media:") == true)
                    {
                        var mediaLink = new Hyperlink { Foreground = Res("HermesLink") };
                        mediaLink.Click += async (_, _) =>
                        {
                            if (Services.MediaRef.Parse(link.Url) is { } m)
                                await Services.MediaService.OpenAsync(m);
                        };
                        AddInlines(mediaLink.Inlines, link, bold, italic, strike);
                        target.Add(mediaLink);
                        break;
                    }
                    if (link.IsImage || !Uri.TryCreate(link.Url, UriKind.Absolute, out var uri) || (uri.Scheme != "http" && uri.Scheme != "https" && uri.Scheme != "mailto"))
                    {
                        AddInlines(target, link, bold, italic, strike);
                        break;
                    }
                    var hyperlink = new Hyperlink { NavigateUri = uri, Foreground = Res("HermesLink") };
                    AddInlines(hyperlink.Inlines, link, bold, italic, strike);
                    target.Add(hyperlink);
                    break;
                }
                case AutolinkInline auto when Uri.TryCreate(auto.Url, UriKind.Absolute, out var autoUri):
                {
                    var hyperlink = new Hyperlink { NavigateUri = autoUri, Foreground = Res("HermesLink") };
                    hyperlink.Inlines.Add(new Run { Text = auto.Url });
                    target.Add(hyperlink);
                    break;
                }
                case HtmlInline html:
                    target.Add(new Run { Text = html.Tag });
                    break;
                case ContainerInline nested:
                    AddInlines(target, nested, bold, italic, strike);
                    break;
            }
        }
    }

    /// True when the paragraph's only content is one `frange-media:` link/image tag.
    private static bool TryMediaInline(ContainerInline? inline, out LinkInline link)
    {
        link = null!;
        if (inline is null) return false;
        foreach (var child in inline)
        {
            switch (child)
            {
                case LinkInline l when l.Url?.StartsWith("frange-media:") == true:
                    if (link is not null) return false;
                    link = l;
                    break;
                case LiteralInline lit when string.IsNullOrWhiteSpace(lit.Content.ToString()):
                case LineBreakInline:
                    break;
                default:
                    return false;
            }
        }
        return link is not null;
    }

    /// The readable text of a link's label (`![alt]` / `[text]`) as plain text.
    private static string InlineText(ContainerInline inline)
    {
        var text = new System.Text.StringBuilder();
        foreach (var child in inline)
            if (child is LiteralInline lit) text.Append(lit.Content.ToString());
        return text.ToString().Trim();
    }

    private static Run Styled(Run run, bool bold, bool italic, bool strike)
    {
        if (bold) run.FontWeight = FontWeights.SemiBold;
        if (italic) run.FontStyle = Windows.UI.Text.FontStyle.Italic;
        if (strike) run.TextDecorations = Windows.UI.Text.TextDecorations.Strikethrough;
        return run;
    }

    private UIElement ListView(ListBlock list)
    {
        var panel = new StackPanel { Spacing = 6 };
        var index = int.TryParse(list.OrderedStart, out var start) ? start : 1;
        foreach (var item in list.OfType<ListItemBlock>())
        {
            var row = new Grid { ColumnSpacing = 10 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            var marker = new TextBlock
            {
                Text = list.IsOrdered ? $"{index++}." : "–",
                FontFamily = Ui.Sans,
                FontSize = 16,
                LineHeight = 26,
                MinWidth = 18,
                Foreground = Res("HermesTextFaint"),
            };
            var content = new StackPanel { Spacing = 6 };
            foreach (var child in item) if (RenderBlock(child) is { } el) content.Children.Add(el);
            Grid.SetColumn(content, 1);
            row.Children.Add(marker);
            row.Children.Add(content);
            panel.Children.Add(row);
        }
        return panel;
    }

    private static bool IsHtmlBlock(string language, string code)
    {
        if (language is "html" or "htm" or "svg") return true;
        if (language.Length > 0 && language != "xml") return false;
        var t = code.TrimStart().ToLowerInvariant();
        return t.StartsWith("<!doctype html") || t.StartsWith("<html") || t.StartsWith("<svg");
    }

    internal static Button QuietAction(string label, bool accent = false)
    {
        var button = new Button
        {
            Content = label,
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            Foreground = Res(accent ? "HermesLink" : "HermesTextDim"),
            FontSize = 13,
        };
        return button;
    }

    internal static Button CopyButton(string code)
    {
        var copy = QuietAction("Copy");
        copy.Click += async (_, _) =>
        {
            var package = new DataPackage();
            package.SetText(code);
            Clipboard.SetContent(package);
            Hermes.Services.Sounds.Play("copy");
            copy.Content = "Copied";
            await Task.Delay(1000);
            copy.Content = "Copy";
        };
        return copy;
    }

    private UIElement CodeBlockView(LeafBlock block)
    {
        var language = ((block as FencedCodeBlock)?.Info ?? "").Trim().ToLowerInvariant();
        var code = block.Lines.ToString().TrimEnd('\n', '\r');
        var closed = block is not FencedCodeBlock f || f.ClosingFencedCharCount > 0;

        if (IsHtmlBlock(language, code))
            return closed ? HtmlPreviewView(code) : StreamingRow(code);

        return CodeContainer(language, code);
    }

    /// Quiet loading row while an HTML/SVG fence is still open during streaming.
    private UIElement StreamingRow(string code)
    {
        var lines = code.Length == 0 ? 1 : code.Split('\n').Length;
        return new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 10,
            Margin = new Thickness(0, 4, 0, 4),
            Children =
            {
                new BlocksSpinner { Size = 14 },
                new TextBlock
                {
                    Text = $"Writing HTML · {lines} lines",
                    FontFamily = Ui.Sans,
                    FontSize = 12,
                    Foreground = Res("HermesTextDim"),
                    VerticalAlignment = VerticalAlignment.Center,
                },
            },
        };
    }

    /// HTML/SVG: the rendered preview is the block; the source sits behind a toggle.
    private UIElement HtmlPreviewView(string code)
    {
        var stack = new StackPanel { Spacing = 8 };
        stack.Children.Add(new GeneratedUiView
        {
            WebMinHeight = 120,
            WebMaxHeight = 480,
            TapToFullscreen = true,
            ShowSourceActions = false,
            Spec = new System.Text.Json.Nodes.JsonObject
            {
                ["status"] = "ready",
                ["html"] = code,
                ["css"] = "",
                ["initialHeight"] = 360,
            },
        });

        var actions = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Spacing = 4,
            HorizontalAlignment = HorizontalAlignment.Right,
        };
        var source = QuietAction("Source");
        actions.Children.Add(source);
        actions.Children.Add(CopyButton(code));
        stack.Children.Add(actions);

        UIElement? codeView = null;
        source.Click += (_, _) =>
        {
            if (codeView is null)
            {
                codeView = CodeContainer("html", code);
                stack.Children.Add(codeView);
                source.Content = "Hide source";
            }
            else
            {
                stack.Children.Remove(codeView);
                codeView = null;
                source.Content = "Source";
            }
        };
        return stack;
    }

    /// Framed code container: header (language + copy), hairline, highlighted mono body, 30-line fold.
    internal static UIElement CodeContainer(string language, string code)
    {
        var stack = new StackPanel();

        var header = new Grid { Margin = new Thickness(12, 8, 12, 8) };
        header.Children.Add(new TextBlock
        {
            Text = language.Length == 0 ? "code" : language,
            FontFamily = Ui.Sans,
            FontSize = 12,
            Foreground = Res("HermesTextFaint"),
            VerticalAlignment = VerticalAlignment.Center,
        });
        var actions = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4, HorizontalAlignment = HorizontalAlignment.Right };
        actions.Children.Add(CopyButton(code));
        header.Children.Add(actions);
        stack.Children.Add(header);
        stack.Children.Add(new Border { Height = 1, Background = Res("HermesBorder") });

        var body = new TextBlock
        {
            FontFamily = new FontFamily("Cascadia Mono, Consolas"),
            FontSize = 13,
            LineHeight = 19,
            IsTextSelectionEnabled = true,
            Foreground = Res("HermesText"),
            Margin = new Thickness(12, 10, 12, 12),
        };
        var scroll = new ScrollViewer
        {
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollBarVisibility = ScrollBarVisibility.Disabled,
            HorizontalScrollMode = ScrollMode.Auto,
            VerticalScrollMode = ScrollMode.Disabled,
            Content = body,
        };
        stack.Children.Add(scroll);

        var lines = code.Split('\n');
        if (lines.Length > 30)
        {
            var collapsed = string.Join('\n', lines[..30]);
            SetCode(body, collapsed, language);
            var fold = QuietAction($"Show all {lines.Length} lines", accent: true);
            var expanded = false;
            fold.Click += (_, _) =>
            {
                expanded = !expanded;
                if (expanded)
                {
                    SetCode(body, code, language);
                    fold.Content = "Show less";
                }
                else
                {
                    SetCode(body, collapsed, language);
                    fold.Content = $"Show all {lines.Length} lines";
                }
            };
            stack.Children.Add(fold);
        }
        else
        {
            SetCode(body, code, language);
        }

        return new Border
        {
            Background = Res("HermesBg"),
            BorderBrush = Res("HermesBorder"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(10),
            Child = stack,
        };
    }

    // Span cache: keyed on (language, code) so re-renders while streaming stay cheap.
    private static readonly Dictionary<string, Services.Highlight.Span[]> SpanCache = new();

    private static Services.Highlight.Span[] CachedSpans(string code, string language)
    {
        var key = language + "" + code;
        if (!SpanCache.TryGetValue(key, out var spans))
        {
            if (SpanCache.Count > 128) SpanCache.Clear();
            SpanCache[key] = spans = Services.Highlight.Spans(code, language).ToArray();
        }
        return spans;
    }

    private static Brush BrushFor(Services.Highlight.Kind kind) => kind switch
    {
        Services.Highlight.Kind.Keyword => Res("SynKeyword"),
        Services.Highlight.Kind.String => Res("SynString"),
        Services.Highlight.Kind.Number => Res("SynNumber"),
        Services.Highlight.Kind.Comment => Res("SynComment"),
        Services.Highlight.Kind.Type => Res("SynType"),
        Services.Highlight.Kind.Attribute => Res("SynAttribute"),
        Services.Highlight.Kind.Function => Res("SynFunction"),
        _ => Res("SynPunctuation"),
    };

    private static void SetCode(TextBlock textBlock, string code, string language)
    {
        textBlock.Inlines.Clear();
        var pos = 0;
        foreach (var span in CachedSpans(code, language))
        {
            if (span.Start > pos)
                textBlock.Inlines.Add(new Run { Text = code.Substring(pos, span.Start - pos) });
            if (span.End > span.Start)
            {
                var run = new Run
                {
                    Text = code.Substring(span.Start, span.End - span.Start),
                    Foreground = BrushFor(span.Kind),
                };
                if (span.Kind == Services.Highlight.Kind.Comment) run.FontStyle = Windows.UI.Text.FontStyle.Italic;
                textBlock.Inlines.Add(run);
            }
            pos = Math.Max(pos, span.End);
        }
        if (pos < code.Length)
            textBlock.Inlines.Add(new Run { Text = code.Substring(pos) });
    }

    private UIElement TableView(Table table)
    {
        var grid = new Grid();
        var rows = table.OfType<TableRow>().ToList();
        var columns = rows.Count == 0 ? 0 : rows.Max(r => r.Count);
        for (var c = 0; c < columns; c++) grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto, MinWidth = 96 });
        for (var r = 0; r < rows.Count; r++)
        {
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            var cells = rows[r].OfType<TableCell>().ToList();
            for (var c = 0; c < cells.Count; c++)
            {
                var cell = new StackPanel();
                foreach (var child in cells[c]) if (child is ParagraphBlock p) cell.Children.Add(Text(p.Inline, 14));
                var wrapper = new Border
                {
                    Padding = new Thickness(14, 8, 14, 8),
                    BorderBrush = Res("HermesBorder"),
                    BorderThickness = new Thickness(0, 0, 0, 1),
                    Child = cell,
                };
                if (rows[r].IsHeader && cell.Children.FirstOrDefault() is TextBlock head)
                {
                    head.Foreground = Res("HermesTextDim");
                    head.FontWeight = FontWeights.SemiBold;
                }
                Grid.SetRow(wrapper, r);
                Grid.SetColumn(wrapper, c);
                grid.Children.Add(wrapper);
            }
        }
        return new Border
        {
            BorderBrush = Res("HermesBorder"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(14),
            Child = new ScrollViewer { HorizontalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollMode = ScrollMode.Auto, VerticalScrollMode = ScrollMode.Disabled, Content = grid },
        };
    }
}
