using Hermes.Models;
using Xunit;

namespace Frange.Tests;

public sealed class RoomRowReuseTests
{
    [Fact]
    public void ChangedMemberContentGetsAFreshDressedRow()
    {
        var oldRow = new RoomTranscriptRow { Id = "m1", Role = "assistant", Content = "Working" };
        var newRow = new RoomTranscriptRow { Id = "m1", Role = "assistant", Content = "Finished" };
        var oldItem = new RoomMemberRowItem("m1", oldRow);
        var fresh = new RoomMemberRowItem("m1", newRow);

        Assert.False(RoomRowReuse.CanReuse(oldItem, fresh, newRow));
    }

    [Fact]
    public void EquivalentMemberContentKeepsTheExistingRow()
    {
        var oldRow = new RoomTranscriptRow { Id = "m1", Role = "assistant", Content = "Same" };
        var newRow = new RoomTranscriptRow { Id = "m1", Role = "assistant", Content = "Same" };
        var oldItem = new RoomMemberRowItem("m1", oldRow);
        var fresh = new RoomMemberRowItem("m1", newRow);

        Assert.True(RoomRowReuse.CanReuse(oldItem, fresh, newRow));
    }

    [Fact]
    public void SystemStateCanUpdateInPlaceButChangedTextCannot()
    {
        var oldRow = new RoomTranscriptRow { Id = "s1", Role = "system", Summary = "Running" };
        var same = new RoomTranscriptRow { Id = "s1", Role = "system", Summary = "Running" };
        var changed = new RoomTranscriptRow { Id = "s1", Role = "system", Summary = "Done" };
        var oldItem = new RoomSystemRowItem("s1", oldRow, false, false, false, false, _ => Task.CompletedTask, _ => Task.CompletedTask);

        Assert.True(RoomRowReuse.CanReuse(oldItem, new RoomSystemRowItem("s1", same, false, false, false, false, _ => Task.CompletedTask, _ => Task.CompletedTask), same));
        Assert.False(RoomRowReuse.CanReuse(oldItem, new RoomSystemRowItem("s1", changed, false, false, false, false, _ => Task.CompletedTask, _ => Task.CompletedTask), changed));
    }

    [Fact]
    public void SpeakerAndApprovalPayloadChangesReplaceTheDressedRow()
    {
        var oldRow = new RoomTranscriptRow
        {
            Id = "a1", Role = "assistant",
            Speaker = new RoomSpeaker { MemberId = "m1", DisplayName = "Old", ColorIndex = 1 },
        };
        var newRow = new RoomTranscriptRow
        {
            Id = "a1", Role = "assistant",
            Speaker = new RoomSpeaker { MemberId = "m1", DisplayName = "New", ColorIndex = 2 },
        };
        Assert.False(RoomRowReuse.CanReuse(new RoomMemberRowItem("a1", oldRow), new RoomMemberRowItem("a1", newRow), newRow));

        static RoomTranscriptRow ApprovalRow(string question) => new()
        {
            Id = "approval-p1", Role = "assistant",
            ToolCalls = [new RoomToolCall { Function = new RoomToolCallFunction { Name = "hermes_prompt_approval", Arguments = $$"""{"promptId":"p1","member_id":"m1","task_id":"t1","request_id":"r1","execution_generation":1,"description":"{{question}}","choices":["once","deny"]}""" } }],
        };
        var oldApproval = RoomApproval.Parse(ApprovalRow("Old question"))!;
        var newApproval = RoomApproval.Parse(ApprovalRow("New question"))!;
        var oldItem = new RoomApprovalRowItem("approval-p1", ApprovalRow("Old question"), oldApproval, (_, _, _) => Task.CompletedTask, null, null, false);
        var fresh = new RoomApprovalRowItem("approval-p1", ApprovalRow("New question"), newApproval, (_, _, _) => Task.CompletedTask, null, null, false);
        Assert.False(RoomRowReuse.CanReuse(oldItem, fresh, ApprovalRow("New question")));
    }
}
