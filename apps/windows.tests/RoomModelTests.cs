using System.Text.Json.Nodes;
using Hermes.Models;
using Xunit;

namespace Frange.Tests;

public class RoomModelTests
{
    private static string ReadFixture(string name)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            var candidate = Path.Combine(dir.FullName, "Fixtures", name);
            if (File.Exists(candidate)) return File.ReadAllText(candidate);
            dir = dir.Parent;
        }
        throw new FileNotFoundException("fixture not found", name);
    }

    private static JsonObject Json(string fixture) => JsonNode.Parse(ReadFixture(fixture))!.AsObject();
    private static T Parse<T>(string fixture) where T : class, new() => RoomJson.Deserialize<T>(Json(fixture));

    [Fact]
    public void RoomListFixtureParses()
    {
        var list = Parse<RoomListResponse>("rooms-list-live.json");
        Assert.True(list.Available);
        Assert.True(list.Driver);
        Assert.Contains("coach", list.SeatableProfiles ?? []);
        Assert.Contains("groups.approve", list.Methods ?? []);
        Assert.Equal(500, list.MaxLogLimit);
        var room = Assert.Single(list.Rooms ?? []);
        Assert.Equal("thorns & theory", room.Name);
        Assert.Equal("815e2e03-8b39-4836-8795-76db369953bf", room.StableId);
        Assert.Equal(6, room.Members?.Count);
        Assert.Equal("idle", room.State);
        Assert.Equal(9, room.LatestSeq);
        Assert.Equal(1, room.Driver?.Counts?["cancelled"]);
        Assert.Equal(3, room.Driver?.Counts?["settled"]);
        var first = room.Members![0];
        Assert.Equal("lumiere2", first.MemberId);
        Assert.Equal("Lumière · Thorns & Theory", first.DisplayName);
        Assert.Equal(3, first.ColorIndex);
    }

    [Fact]
    public void OpenFixtureParses()
    {
        var open = Parse<RoomOpenResponse>("room-open-live.json");
        Assert.True(open.ChangeEvents);
        Assert.Equal("everyone", open.Context?.Routing);
        Assert.Equal(3, open.Driver?.MaxRounds);
        Assert.Equal(5, open.Driver?.MaxContinues);
        Assert.Equal(6, open.Room?.Members?.Count);
        Assert.Empty(open.Presence ?? []);
        Assert.Empty(open.PendingActions ?? []);
        Assert.Equal(new[] { "r1", "r2", "r5", "r6", "r8", "r9" }, (open.Rows ?? []).Select(row => row.Id).ToArray());
        Assert.Equal("hi!", open.Rows![0].Content);
        Assert.Equal("lumiere2", open.Rows[1].Speaker?.Handle);
        Assert.Equal(0, open.Rows[1].RoundIndex);
        Assert.Equal(0, open.Rows[1].MemberIndex);
        Assert.StartsWith("dtask:", open.Rows[1].TaskId);
        Assert.Equal(9, open.Paging?.Cursor);
        Assert.Equal(1, open.Paging?.OldestSeq);
    }

    [Fact]
    public void StatusOnlyFixtureHasNoRowsAndStillCarriesDriverState()
    {
        var open = Parse<RoomOpenResponse>("room-open-status-live.json");
        Assert.Empty(open.Rows ?? []);
        Assert.Null(open.Paging?.OldestSeq);
        Assert.Equal(9, open.Paging?.LatestSeq);
        Assert.NotNull(open.Driver);
    }

    [Fact]
    public void BackwardFixtureCarriesPagingWindow()
    {
        var open = Parse<RoomOpenResponse>("room-open-backward-live.json");
        var row = Assert.Single(open.Rows ?? []);
        Assert.Equal(5, row.Seq);
        Assert.Equal("user", row.Role);
        Assert.Equal("backward", open.Paging?.Mode);
        Assert.Equal(3, open.Paging?.OldestSeq);
        Assert.Equal(5, open.Paging?.NewestSeq);
        Assert.True(open.Paging?.HasMore);
        Assert.True(open.Paging?.HasOlder);
        Assert.True(open.Paging?.HasNewer);
    }

    [Fact]
    public void EveryRoomResponseModelToleratesEmptyOrMissingPayloads()
    {
        var empty = new JsonObject();
        RoomJson.Deserialize<RoomErrorResponse>(empty);
        RoomJson.Deserialize<RoomListResponse>(empty);
        RoomJson.Deserialize<RoomOpenResponse>(empty);
        RoomJson.Deserialize<RoomSummary>(empty);
        RoomJson.Deserialize<RoomMember>(empty);
        RoomJson.Deserialize<RoomContext>(empty);
        RoomJson.Deserialize<RoomDriverStatus>(empty);
        RoomJson.Deserialize<RoomPaging>(empty);
        RoomJson.Deserialize<RoomPresenceEntry>(empty);
        RoomJson.Deserialize<RoomTranscriptRow>(empty);
        RoomJson.Deserialize<RoomCreateResponse>(empty);
        RoomJson.Deserialize<RoomSendResponse>(empty);
        RoomJson.Deserialize<RoomControlResponse>(empty);
        RoomJson.Deserialize<RoomMembersResponse>(empty);
        RoomJson.Deserialize<RoomRenameResponse>(empty);
        RoomJson.Deserialize<RoomContextResponse>(empty);
        RoomJson.Deserialize<RoomDisbandResponse>(empty);
        RoomJson.Deserialize<RoomChangeEvent>(empty);
        RoomJson.Deserialize<RoomErrorResponse>((JsonObject?)null);
    }

    [Fact]
    public void TranscriptReplaceKeepsStableProjectionOrder()
    {
        var open = Parse<RoomOpenResponse>("room-open-live.json");
        var projection = new RoomTranscriptProjection();
        projection.Replace(open.Rows ?? []);
        Assert.Equal(new[] { "r1", "r2", "r5", "r6", "r8", "r9" }, projection.Rows.Select(row => row.Id).ToArray());
        Assert.Equal("room", projection.Rows[4].Tone);
        Assert.Equal("turn.cancelled", projection.Rows[5].Kind);
    }

    [Fact]
    public void TranscriptMergeReplacesByStableIdAndAppendsForwardRows()
    {
        var open = Parse<RoomOpenResponse>("room-open-live.json");
        var projection = new RoomTranscriptProjection();
        projection.Replace(open.Rows ?? []);
        var replacementRow = new RoomTranscriptRow
        {
            Id = open.Rows![1].Id,
            Role = open.Rows[1].Role,
            Kind = open.Rows[1].Kind,
            Seq = open.Rows[1].Seq,
            EventId = open.Rows[1].EventId,
            Content = "replacement",
        };
        var added = new RoomTranscriptRow { Id = "r10", Role = "user", Kind = "message.user", Seq = 10, Content = "next" };
        projection.Merge([replacementRow, added]);
        Assert.Equal(7, projection.Rows.Count);
        Assert.Equal("replacement", projection.Rows[1].Content);
        Assert.Equal("r10", projection.Rows[^1].Id);
    }

    [Fact]
    public void TranscriptPrependMergesBackwardPagesWithoutDuplicates()
    {
        var open = Parse<RoomOpenResponse>("room-open-live.json");
        var page = Parse<RoomOpenResponse>("room-open-backward-live.json");
        var projection = new RoomTranscriptProjection();
        projection.Replace(open.Rows ?? []);
        projection.Prepend(page.Rows ?? []);
        Assert.Equal(new[] { "r1", "r2", "r5", "r6", "r8", "r9" }, projection.Rows.Select(row => row.Id).ToArray());
        projection.Prepend([new RoomTranscriptRow { Id = "r0", Role = "system", Seq = 0, Summary = "older" }, page.Rows![0]]);
        Assert.Equal("r0", projection.Rows[0].Id);
        Assert.Equal(7, projection.Rows.Count);
    }

    [Fact]
    public void ExplicitRoundSeparatorFromBridgeProjectionSurvivesMerging()
    {
        var projection = new RoomTranscriptProjection();
        projection.Replace([
            new RoomTranscriptRow { Id = "r3-round", Role = "system", Kind = "room.round", Tone = "round", Seq = 3, Summary = "Round 2" },
            new RoomTranscriptRow { Id = "r4", Role = "assistant", Kind = "message.member", Seq = 4, RoundIndex = 1, MemberIndex = 0, Content = "x" },
        ]);
        Assert.Equal(new[] { "r3-round", "r4" }, projection.Rows.Select(row => row.Id).ToArray());
        Assert.Equal("Round 2", projection.Rows[0].Summary);
    }

    [Fact]
    public void LaterRoundWithoutPlannerAnchorDoesNotInventSeparator()
    {
        var projection = new RoomTranscriptProjection();
        projection.Replace([
            new RoomTranscriptRow { Id = "r1", Role = "assistant", Kind = "message.member", Seq = 1, RoundIndex = 0, MemberIndex = 1, Content = "x" },
            new RoomTranscriptRow { Id = "r2", Role = "assistant", Kind = "message.member", Seq = 2, RoundIndex = 1, MemberIndex = 1, Content = "x" },
        ]);
        Assert.DoesNotContain(projection.Rows, row => row.Id == "r2-round");
    }

    [Fact]
    public void ApprovalParsesFromHermesPromptToolCall()
    {
        var arguments = new JsonObject
        {
            ["request_id"] = "req-9",
            ["execution_generation"] = 4,
            ["description"] = "producer wants to use the browser",
            ["command"] = "browser open",
            ["promptId"] = "req-9",
            ["choices"] = new JsonArray("once", "deny"),
        };
        var row = new RoomTranscriptRow
        {
            Id = "approval:req-9", Role = "assistant", Kind = "message.member", Seq = 12, TaskId = "dtask:abc",
            Speaker = new RoomSpeaker { MemberId = "producer", Handle = "producer" },
            ToolCalls = [new RoomToolCall { Function = new RoomToolCallFunction { Name = "hermes_prompt_approval", Arguments = arguments.ToJsonString() } }],
        };
        var approval = RoomApproval.Parse(row);
        Assert.NotNull(approval);
        Assert.Equal("req-9", approval!.RequestId);
        Assert.Equal("producer", approval.MemberId);
        Assert.Equal("dtask:abc", approval.TaskId);
        Assert.Equal(4, approval.Generation);
        Assert.Equal("producer wants to use the browser", approval.Prompt.Question);
        Assert.Equal("browser open", approval.Prompt.Detail);
        Assert.Equal(["once", "deny"], approval.Prompt.Choices.Select(choice => choice.Value).ToArray());
    }

    [Theory]
    [InlineData("{}", false)]
    [InlineData("{\"request_id\":\"req\",\"execution_generation\":0}", false)]
    [InlineData("{\"request_id\":\"req\",\"execution_generation\":1}", true)]
    public void ApprovalRequiresPositiveGenerationAndPromptId(string arguments, bool expected)
    {
        var row = new RoomTranscriptRow
        {
            Role = "assistant", Kind = "message.member", TaskId = "t",
            Speaker = new RoomSpeaker { MemberId = "m" },
            ToolCalls = [new RoomToolCall { Function = new RoomToolCallFunction { Name = "hermes_prompt_approval", Arguments = arguments } }],
        };
        Assert.Equal(expected, RoomApproval.Parse(row) is not null);
    }

    [Fact]
    public void PresenceEntryLabelsUseSpeakerColorAndTool()
    {
        var presence = RoomJson.Deserialize<RoomPresenceEntry>(new JsonObject
        {
            ["memberId"] = "coach",
            ["speaker"] = new JsonObject { ["memberId"] = "coach", ["handle"] = "coach", ["colorIndex"] = 2 },
            ["status"] = "running", ["roundIndex"] = 1, ["tool"] = "browser",
        });
        Assert.Equal("coach · running · browser", presence.DisplayLabel);
        Assert.Equal(2, presence.EffectiveColorIndex);
    }

    [Fact]
    public void MentionDetectionFollowsCaretAndTokenRules()
    {
        var mention = RoomMentions.ActiveMention("hello @prod", 11);
        Assert.NotNull(mention);
        Assert.Equal("prod", mention!.Query);
        Assert.Null(RoomMentions.ActiveMention("hello@prod", 10));
        Assert.Null(RoomMentions.ActiveMention("hello @pro d", 12));
        var query48 = new string('a', 48);
        Assert.NotNull(RoomMentions.ActiveMention("@" + query48, 49));
        Assert.Null(RoomMentions.ActiveMention("@" + query48 + "x", 50));
    }

    [Fact]
    public void MentionCompletionInsertsHandleAndMovesCaretAfterTrailingSpace()
    {
        var mention = RoomMentions.ActiveMention("hi @pro rest", 7)!;
        var (text, caret) = RoomMentions.Complete("hi @pro rest", mention, "producer");
        Assert.Equal("hi @producer  rest", text);
        Assert.Equal(13, caret);
    }

    [Fact]
    public void RefusalShapeParsesTextReasonAndEventId()
    {
        var send = RoomJson.Deserialize<RoomErrorResponse>(new JsonObject
        {
            ["admitted"] = false, ["reason"] = "unknown_mention", ["text"] = "hi @nobody", ["eventId"] = "evt",
        });
        Assert.False(send.Admitted);
        Assert.Equal("unknown_mention", send.Reason);
        Assert.Equal("hi @nobody", send.Text);
        Assert.Equal("evt", send.EventId);
    }
}
