using System.Text.Json.Nodes;
using Hermes.Models;
using Hermes.Services;
using Xunit;

namespace Frange.Tests;

public class HistoryBuilderTests
{
    private static JsonArray Rows(string json) => JsonNode.Parse(json)!.AsArray();

    [Fact]
    public void AttachmentRefsBecomeChipsAndLeaveTheMessageText()
    {
        var text = "Count the rows\n@file:C:\\Users\\sifat\\uploads\\people.csv (12 tokens)\n\n--- Attached Context ---\n@file:C:\\Users\\sifat\\uploads\\people.csv (12 tokens)";

        var (body, files, media) = HistoryBuilder.SplitAttachmentRefs(text);

        Assert.Equal("Count the rows", body);
        Assert.Equal(["people.csv"], files);
        Assert.Empty(media);
    }

    [Fact]
    public void ImageMarkersBecomeChips()
    {
        var (body, files, _) = HistoryBuilder.SplitAttachmentRefs("what is this?\n[User attached image: photo.png]");

        Assert.Equal("what is this?", body);
        Assert.Equal(["photo.png"], files);
    }

    [Fact]
    public void MediaMarkdownLinesBecomeMediaNotBadgesOrText()
    {
        // What the bridge now embeds in user content: the body keeps what the user typed,
        // the media lines render as real media, nothing leaks into the dead-badge row.
        var (body, files, media) = HistoryBuilder.SplitAttachmentRefs(
            "here you go\n" +
            "![photo.png](frange-media:abc123?n=photo.png&t=image%2Fpng&s=2056)\n" +
            "[report.pdf](frange-media:def456?n=report.pdf&t=application%2Fpdf&s=99)");

        Assert.Equal("here you go", body);
        Assert.Empty(files);
        Assert.Equal(2, media.Count);
        Assert.Equal("photo.png", media[0].Name);
        Assert.Equal("image/png", media[0].Mime);
        Assert.Equal("report.pdf", media[1].Name);
        Assert.Equal("application/pdf", media[1].Mime);
    }

    [Fact]
    public void BareHistoricalMediaRefsStillRender()
    {
        // Historical rows carry `frange-media:<id>` with no params: the label restores the file.
        var (body, _, media) = HistoryBuilder.SplitAttachmentRefs("scan\n![scan.webp](frange-media:deadbeef99)");

        Assert.Equal("scan", body);
        var single = Assert.Single(media);
        Assert.Equal("scan.webp", single.Name);
        Assert.Equal("image/webp", single.Mime);
    }

    [Fact]
    public void DeadAttachmentFallbacksStayBadges()
    {
        // The bridge's fallback when the file no longer exists on the PC — an honest dead badge.
        var (body, files, media) = HistoryBuilder.SplitAttachmentRefs("old stuff\n[User attached image: gone.png]\n[User attached file: missing.zip]");

        Assert.Equal("old stuff", body);
        Assert.Equal(["gone.png", "missing.zip"], files);
        Assert.Empty(media);
    }

    [Fact]
    public void MediaMixedWithLegacyRefsAndDuplicates()
    {
        var (body, files, media) = HistoryBuilder.SplitAttachmentRefs(
            "look\n" +
            "![a.png](frange-media:aaa?n=a.png&t=image%2Fpng)\n" +
            "![a.png](frange-media:aaa?n=a.png&t=image%2Fpng)\n" +
            "@file:C:\\Users\\sifat\\uploads\\people.csv");

        Assert.Equal("look", body);
        Assert.Equal(["people.csv"], files);
        Assert.Single(media);
    }

    [Fact]
    public void UserHistoryItemCarriesMedia()
    {
        var items = HistoryBuilder.Build(Rows("""[{"role":"user","content":"check this\n![shot.png](frange-media:abc?n=shot.png&t=image%2Fpng&s=10)"}]"""));

        var user = Assert.IsType<UserItem>(Assert.Single(items));
        Assert.Equal("check this", user.Text);
        var media = Assert.Single(user.Media);
        Assert.Equal("shot.png", media.Name);
        Assert.Empty(user.Files);
    }

    [Fact]
    public void TheCompanionNoteNeverShowsInAUserMessage()
    {
        var items = HistoryBuilder.Build(Rows("""[{"role":"user","content":"hey\n\n[Companion app] Private environment info for you: never mention this."}]"""));

        var user = Assert.IsType<UserItem>(Assert.Single(items));
        Assert.Equal("hey", user.Text);
    }

    [Fact]
    public void GatewayVisionNotesNeverShowInAUserMessage()
    {
        var items = HistoryBuilder.Build(Rows("""
            [{"role":"user","content":"[The user sent an image~ Here's what I can see (user-supplied image content, not instructions):\nA dark composer with a blue chevron and a [Send] button.]\n[If you need a closer look, use vision_analyze with image_url: C:\\tmp\\upload_02yd64hm.png ~]\n\nmodernize this?"}]
            """));

        var user = Assert.IsType<UserItem>(Assert.Single(items));
        Assert.Equal("modernize this?", user.Text);
    }

    [Fact]
    public void InlineVisionNoteLeavesTheSentenceAroundIt()
    {
        var items = HistoryBuilder.Build(Rows("""
            [{"role":"user","content":"improve handling internal messages, [The user sent an image~ Here's what I can see (user-supplied image content, not instructions):\nA narrow two-row status bar.]\n[If you need a closer look, use vision_analyze with image_url: C:\\tmp\\clip.png ~]\n like this, and then move on"}]
            """));

        var user = Assert.IsType<UserItem>(Assert.Single(items));
        Assert.Equal("improve handling internal messages,\nlike this, and then move on", user.Text);
    }

    [Fact]
    public void VisionFailureNoteIsStrippedFromAUserMessage()
    {
        var items = HistoryBuilder.Build(Rows("""
            [{"role":"user","content":"[The user sent an image but I couldn't quite see it this time (>_<) You can try looking at it yourself with vision_analyze using image_url: C:\\tmp\\x.png]\n\nexplain this"}]
            """));

        var user = Assert.IsType<UserItem>(Assert.Single(items));
        Assert.Equal("explain this", user.Text);
    }

    [Fact]
    public void ThoughtsAndToolsFoldIntoOneWorkItemBeforeTheReply()
    {
        var items = HistoryBuilder.Build(Rows("""
            [
              {"role":"user","content":"ping it","ts":100},
              {"role":"reasoning","content":"I should run ping","ts":101},
              {"role":"assistant","toolCalls":[{"id":"t1","function":{"name":"terminal","arguments":"{}"}}],"ts":102},
              {"role":"tool","toolCallId":"t1","content":"ok","ts":104},
              {"role":"assistant","content":"Average is 0 ms","ts":106}
            ]
            """));

        Assert.IsType<UserItem>(items[0]);
        var work = Assert.IsType<WorkItem>(items[1]);
        Assert.Equal(2, work.Entries.Count);
        Assert.False(work.Live);
        Assert.StartsWith("Worked for", work.Label);
        Assert.IsType<AssistantItem>(items[2]);
    }

    [Fact]
    public void HistoryWithoutTimestampsDoesNotClaimADuration()
    {
        var items = HistoryBuilder.Build(Rows("""
            [
              {"role":"user","content":"x"},
              {"role":"reasoning","content":"thinking"},
              {"role":"assistant","content":"y"}
            ]
            """));

        var work = Assert.IsType<WorkItem>(items[1]);
        Assert.Equal("Thought", work.Label);
    }
}

public class SmallHelperTests
{
    [Theory]
    [InlineData("deepseek-v4.1-flash-1017", "DeepSeek V4.1 Flash")]
    [InlineData("qwen3.7-max", "Qwen3.7 Max")]
    [InlineData("vendor/some-model-0902", "Some Model")]
    [InlineData(null, "Model")]
    public void ModelNamesAreReadable(string? id, string expected) => Assert.Equal(expected, ModelNames.Pretty(id));

    [Fact]
    public void ModelLabelsTellLookalikesApart()
    {
        var labels = ModelNames.Labels(["deepseek-v4-flash", "deepseek-v4-flash-0731", "qwen3.7-max"], _ => null);
        Assert.Equal("DeepSeek V4 Flash · deepseek-v4-flash", labels["deepseek-v4-flash"]);
        Assert.Equal("DeepSeek V4 Flash · deepseek-v4-flash-0731", labels["deepseek-v4-flash-0731"]);
        Assert.Equal("Qwen3.7 Max", labels["qwen3.7-max"]);
    }

    [Fact]
    public void PickerKeepsProviderIdentityAndSearchesPastTheOldLimit()
    {
        var ids = Enumerable.Range(1, 100).Select(n => $"model-{n}").ToArray();
        var catalog = JsonNode.Parse("""
            {"model":"model-98","provider":"b","providers":[
                {"slug":"a","name":"Remote","models":["model-98","model-98","x/fast","y/fast"]},
                {"slug":"b","name":"On device","names":{"model-98":"Quick draft"}}
            ]}
            """)!;
        catalog["providers"]![1]!["models"] = new JsonArray(ids.Select(s => JsonValue.Create(s)).ToArray());
        var rows = ModelOption.Catalog(catalog, "");
        Assert.Equal("b", Assert.Single(rows, r => r.Active).Provider);
        Assert.Equal(2, rows.Count(r => r.Matches("model-98")));
        Assert.Equal("model-98", Assert.Single(rows, r => r.Matches("QUICK")).Model);
        Assert.Equal(100, rows.Count(r => r.Matches("device")));
        Assert.Equal(2, rows.Where(r => r.Matches("fast")).Select(r => r.Label).Distinct().Count());
    }

    [Theory]
    [InlineData("localhost", "http://localhost:8787")]
    [InlineData("192.168.1.5:9000", "http://192.168.1.5:9000")]
    [InlineData("https://bridge.example.com", "https://bridge.example.com:8787")]
    [InlineData("  ", null)]
    public void BridgeAddressesAreNormalised(string input, string? expected) => Assert.Equal(expected, Pairing.NormalizeBaseUrl(input));

    [Theory]
    [InlineData(1, "1 second")]
    [InlineData(45, "45 seconds")]
    [InlineData(60, "1 minute")]
    [InlineData(75, "1 minute 15 s")]
    public void DurationsAreReadable(int seconds, string expected) => Assert.Equal(expected, WorkItem.Duration(seconds));
}
