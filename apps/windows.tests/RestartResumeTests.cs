using Hermes.Services;
using Xunit;

namespace Frange.Tests;

public class RestartResumeTests
{
    [Fact]
    public void ResumeRequiresAnExistingConversationAndThePersistentChoice()
    {
        var plan = RestartResume.Plan(autoResume: true, activeThreadId: " chat-123 ");

        Assert.True(plan.Resume);
        Assert.Equal("chat-123", plan.ThreadId);
        Assert.False(RestartResume.Plan(autoResume: false, activeThreadId: "chat-123").Resume);
        Assert.False(RestartResume.Plan(autoResume: true, activeThreadId: null).Resume);
        Assert.False(RestartResume.Plan(autoResume: true, activeThreadId: "   ").Resume);
    }

    [Fact]
    public void NoConversationCanStillRestartWithoutResume()
    {
        var plan = RestartResume.Plan(autoResume: true, activeThreadId: null);

        Assert.False(plan.Resume);
        Assert.Null(plan.ThreadId);
    }

    [Fact]
    public void CodingAgentMarkerIsNotAResumableHermesSession()
    {
        var plan = RestartResume.Plan(autoResume: true, activeThreadId: " agent:opencode ");

        Assert.False(plan.Resume);
        Assert.Null(plan.ThreadId);
    }
}
