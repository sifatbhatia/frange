using System.Text.Json;
using System.Text.Json.Nodes;
using CommunityToolkit.Mvvm.ComponentModel;

namespace Hermes.Models;

// Owned by one chat view model, never persisted or sent back to the PC.
public sealed class ComparisonChoices
{
    private readonly Dictionary<Comparison.Key, double> _values = [];

    public Comparison? Read(string thread, JsonObject content)
    {
        if (content["scale"] is not JsonObject scale) return null;
        try
        {
            var data = scale.Deserialize<Comparison.Spec>(JsonSerializerOptions.Web);
            var status = content["status"]?.GetValue<string>();
            if (data is not { Type: "scale", Id.Length: > 0 and <= 48, Label.Length: > 0 and <= 80,
                Unit.Length: > 0 and <= 20, Min: >= 0, Max: <= 1000000, Step: > 0, Rows.Length: <= 8 }
                || !data.Id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_')
                || data.Min >= data.Max || data.Initial < data.Min || data.Initial > data.Max
                || (data.Initial - data.Min) % data.Step != 0 || (data.Max - data.Min) % data.Step != 0
                || data.Rows.Any(row => row is not { Label.Length: > 0 and <= 80, Rate: >= 0 and <= 1000000 })
                || status is not ("ready" or "building") || status == "ready" && data.Rows.Length == 0) return null;
            var key = new Comparison.Key(thread, data.Id, data.Label, data.Unit, data.Min, data.Max, data.Step);
            return new Comparison(key, data.Rows, status == "building", _values.GetValueOrDefault(key, data.Initial), value =>
            {
                if (_values.Count >= 128 && !_values.ContainsKey(key)) _values.Remove(_values.Keys.First());
                _values[key] = value;
            });
        }
        catch (JsonException) { return null; }
        catch (InvalidOperationException) { return null; }
    }
}

public sealed class Comparison : ObservableObject
{
    internal sealed record Row(string Label, double Rate);
    internal sealed record Spec(string Type, string Id, string Label, string Unit, int Min, int Max, int Step, int Initial, Row[] Rows);
    internal sealed record Key(string Thread, string Id, string Label, string Unit, int Min, int Max, int Step);
    private readonly Key _key;
    private readonly Action<double> _save;
    private Row[] _rows;
    private bool _building;
    private double _value;

    internal Comparison(Key key, Row[] rows, bool building, double value, Action<double> save)
    {
        _key = key;
        _rows = rows;
        _building = building;
        _value = value;
        _save = save;
    }

    public double Minimum => _key.Min;
    public double Maximum => _key.Max;
    public double Step => _key.Step;
    public string Label => _key.Label;
    public string Heading => $"{Label}: {Value:N0}";
    public string Results => string.Join("\n", _rows.Select(row => $"{row.Label}    {row.Rate * Value:N2} {_key.Unit}")
        .Concat(_building ? ["Comparing..."] : Array.Empty<string>()));
    public double Value
    {
        get => _value;
        set
        {
            if (value < Minimum || value > Maximum || (value - Minimum) % Step != 0 || !SetProperty(ref _value, value)) return;
            _save(value);
            OnPropertyChanged(nameof(Heading));
            OnPropertyChanged(nameof(Results));
        }
    }

    public bool Update(Comparison? next)
    {
        if (next is null || next._key != _key) return false;
        _rows = next._rows;
        _building = next._building;
        OnPropertyChanged(nameof(Results));
        return true;
    }
}
