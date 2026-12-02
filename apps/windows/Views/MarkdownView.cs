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
            var start = Math.Min(block.Span.Start, text.Length);
            var source = text.Substring(start, Math.Min(block.Span.Length, text.Length - start));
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

    private UIElement? RenderBlock(Block block)
    {
        switch (block)
        {
            case ParagraphBlock p:
                return Text(p.Inline, 17);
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
                return new TextBlock { Text = html.Lines.ToString(), TextWrapping = TextWrapping.Wrap, Foreground = Res("HermesTextDim"), IsTextSelectionEnabled = true };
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
                FontSize = 17,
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

    private UIElement CodeBlockView(LeafBlock block)
    {
        var language = (block as FencedCodeBlock)?.Info ?? "";
        var code = block.Lines.ToString().TrimEnd('\n', '\r');

        var copy = new Button
        {
            Content = "Copy",
            Style = (Style)Application.Current.Resources["QuietButtonStyle"],
            Foreground = Res("HermesTextDim"),
            FontSize = 13,
        };
        copy.Click += async (_, _) =>
        {
            var package = new DataPackage();
            package.SetText(code);
            Clipboard.SetContent(package);
            Hermes.Services.Sounds.Play("copy");
            copy.Content = "Copied";
            await Task.Delay(1400);
            copy.Content = "Copy";
        };

        var header = new Grid { Margin = new Thickness(16, 10, 16, 0) };
        header.Children.Add(new TextBlock { Text = string.IsNullOrWhiteSpace(language) ? "text" : language, FontSize = 12, Foreground = Res("HermesTextFaint"), VerticalAlignment = VerticalAlignment.Center });
        var actions = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4, HorizontalAlignment = HorizontalAlignment.Right };
        header.Children.Add(actions);

        // HTML and SVG can be previewed in place, in the same isolated web view generated cards use.
        var previewable = language.Trim().ToLowerInvariant() is "html" or "htm" or "svg";
        Button? preview = null;
        GeneratedUiView? live = null;
        var stack = new StackPanel();
        if (previewable)
        {
            preview = new Button
            {
                Content = "Preview",
                Style = (Style)Application.Current.Resources["QuietButtonStyle"],
                Foreground = Res("HermesLink"),
                FontSize = 13,
            };
            preview.Click += (_, _) =>
            {
                if (live is null)
                {
                    live = new GeneratedUiView
                    {
                        Margin = new Thickness(16, 0, 16, 14),
                        Spec = new System.Text.Json.Nodes.JsonObject
                        {
                            ["status"] = "ready",
                            ["html"] = code,
                            ["css"] = "",
                            ["initialHeight"] = 360,
                        },
                    };
                    stack.Children.Add(live);
                    preview.Content = "Hide preview";
                }
                else
                {
                    stack.Children.Remove(live);
                    live = null;
                    preview.Content = "Preview";
                }
            };
            actions.Children.Add(preview);
        }
        actions.Children.Add(copy);

        var body = new ScrollViewer
        {
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollBarVisibility = ScrollBarVisibility.Disabled,
            HorizontalScrollMode = ScrollMode.Auto,
            Content = new TextBlock
            {
                Text = code,
                FontFamily = new FontFamily("Cascadia Mono, Consolas"),
                FontSize = 14,
                LineHeight = 21,
                IsTextSelectionEnabled = true,
                Foreground = Res("HermesText"),
                Margin = new Thickness(16, 6, 16, 14),
            },
        };

        stack.Children.Insert(0, body);
        stack.Children.Insert(0, header);
        return new Border
        {
            Background = Res("HermesRaised"),
            BorderBrush = Res("HermesBorder"),
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(14),
            Child = stack,
        };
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
