# Analyse

The **Analyse** page draws the history of your equipments: one measurement, or several on the same chart. You can save a chart and find it again in the menu.

## Making a chart

1. Open **Analyse**, then **New chart**.
2. Choose a zone, an equipment, then a metric. Each one you choose is added to the chart.
3. Choose **Day**, **Week**, **Month** or **Year**, and move in time with the arrows.

An admin can save the chart. A saved chart keeps its series, their colors and its period, and always opens on today.

Click the dot of a series, or its name under the chart, to change its color.

## Rain and energy: bars { #bars }

Rain and energy are amounts, so they are drawn as bars. The period decides what a bar covers:

| Period | One bar per |
| ------ | ----------- |
| Day    | hour        |
| Week   | day         |
| Month  | day         |
| Year   | month       |

An hour or a day without data keeps its place, so the chart reads like a calendar. The total for the period is written above it, for example `32 mm` or `14.3 kWh`.

## Several series on one chart { #mixing }

- **Measurements together**, such as a temperature and a humidity. With two units, each has its own scale, one on each side.
- **Measurements and rain or energy**: the curve is drawn over the bars, and the bars have their own scale on the right. Point at the chart to read both. When the bar covers more than the point of the curve, a day of rain under an hour of temperature for example, the bar's value says which day it is.
- **Measurements and states**, such as a temperature and the heater that is on or off. The states have their own scale on the right.

States and rain or energy cannot share a chart: the metrics that do not fit are greyed out. Clear the chart to start another.

## Display options

- **Min/max envelope**: a light band around a curve shows the lowest and highest values behind each average. It is offered when the points are averages, from a day of data up.
- **Fitted Y axis**: the scale of the curves fits their values instead of starting at zero. Useful for a temperature that moves by a few degrees. Bars always start at zero.
