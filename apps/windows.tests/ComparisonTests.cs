using System.Text.Json.Nodes;
using Hermes.Models;
using Xunit;

namespace Frange.Tests;

public class ComparisonTests
{
    [Fact]
    public void ChoiceSurvivesStreamingAndReopenWithinOneChat()
    {
        var choices = new ComparisonChoices();
        var body = JsonNode.Parse("""
            {"status":"building","scale":{"type":"scale","id":"take","label":"Minutes","unit":"MB",
              "min":5,"max":180,"step":5,"initial":45,"rows":[]}}
            """)!.AsObject();
        var control = choices.Read("one", body)!;
        control.Value = 60;
        control.Value = 61;
        body["status"] = "ready";
        body["scale"]!["rows"] = JsonNode.Parse("""[{"label":"PCM","rate":11.52}]""");
        Assert.True(control.Update(choices.Read("one", body)));
        Assert.Contains((60 * 11.52).ToString("N2"), control.Results);
        Assert.Equal(60, choices.Read("one", body)!.Value);
        Assert.Equal(45, choices.Read("two", body)!.Value);
        body["scale"]!["step"] = 0;
        Assert.Null(choices.Read("one", body));
    }
}
