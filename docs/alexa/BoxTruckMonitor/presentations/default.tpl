{
    "type": "APL",
    "version": "2024.3",
    "theme": "dark",
    "extensions": [
        {
            "name": "DataStore",
            "uri": "alexaext:datastore:10"
        }
    ],
    "settings": {
        "DataStore": {
            "dataBindings": [
                {
                    "namespace": "SasquatchPropertyMonitor",
                    "key": "boxTruck",
                    "dataBindingName": "DS_BoxTruck",
                    "dataType": "OBJECT"
                },
                {
                    "namespace": "SasquatchPropertyMonitor",
                    "key": "van",
                    "dataBindingName": "DS_Van",
                    "dataType": "OBJECT"
                }
            ]
        }
    },
    "mainTemplate": {
        "parameters": [],
        "item": {
            "type": "Frame",
            "width": "100vw",
            "height": "100vh",
            "backgroundColor": "#10211b",
            "borderRadius": 18,
            "item": {
                "type": "Container",
                "id": "fleetTemperatureWidget",
                "width": "100%",
                "height": "100%",
                "padding": 16,
                "items": [
                    {
                        "type": "Container",
                        "direction": "row",
                        "alignItems": "center",
                        "items": [
                            {
                                "type": "Image",
                                "source": "https://sightings.sasquatchcarpet.com/apple-touch-icon.png",
                                "width": 32,
                                "height": 32,
                                "scale": "best-fit"
                            },
                            {
                                "type": "Text",
                                "text": "Vehicle temperatures",
                                "fontSize": 20,
                                "fontWeight": "800",
                                "paddingLeft": 10
                            }
                        ]
                    },
                    {
                        "type": "Container",
                        "grow": 1,
                        "shrink": 1,
                        "direction": "${viewport.width > viewport.height ? 'row' : 'column'}",
                        "spacing": 8,
                        "paddingTop": 10,
                        "paddingBottom": 10,
                        "items": [
                            {
                                "type": "Frame",
                                "grow": 1,
                                "shrink": 1,
                                "borderRadius": 12,
                                "backgroundColor": "${DS_BoxTruck.alarmActive ? '#641e18' : '#18342a'}",
                                "item": {
                                    "type": "Container",
                                    "padding": 12,
                                    "items": [
                                        {
                                            "type": "Container",
                                            "direction": "row",
                                            "alignItems": "center",
                                            "items": [
                                                {
                                                    "type": "Text",
                                                    "text": "Box Truck",
                                                    "fontSize": 20,
                                                    "fontWeight": "800",
                                                    "grow": 1
                                                },
                                                {
                                                    "type": "Text",
                                                    "text": "${DS_BoxTruck.updatedLabel || 'Waiting'}",
                                                    "fontSize": 12,
                                                    "color": "#9ab5a8"
                                                }
                                            ],
                                            "width": "100%",
                                            "justifyContent": "spaceBetween"
                                        },
                                        {
                                            "type": "Text",
                                            "text": "${DS_BoxTruck.displayTemperature || '—'}",
                                            "fontSize": "${viewport.width < 400 ? 52 : 54}",
                                            "fontWeight": "900",
                                            "letterSpacing": -2
                                        },
                                        {
                                            "type": "Text",
                                            "text": "Low ${DS_BoxTruck.displayLow || '—'}   ·   High ${DS_BoxTruck.displayHigh || '—'}",
                                            "fontSize": 13,
                                            "color": "#9ab5a8"
                                        },
                                        {
                                            "type": "Text",
                                            "when": "${DS_BoxTruck.alarmActive}",
                                            "text": "${DS_BoxTruck.alarmLabel}",
                                            "fontSize": 14,
                                            "fontWeight": "900",
                                            "color": "#ffb4a9"
                                        }
                                    ]
                                },
                                "spacing": 0
                            },
                            {
                                "type": "Frame",
                                "grow": 1,
                                "shrink": 1,
                                "borderRadius": 12,
                                "backgroundColor": "${DS_Van.alarmActive ? '#641e18' : '#18342a'}",
                                "item": {
                                    "type": "Container",
                                    "padding": 12,
                                    "items": [
                                        {
                                            "type": "Container",
                                            "direction": "row",
                                            "alignItems": "center",
                                            "items": [
                                                {
                                                    "type": "Text",
                                                    "text": "Van",
                                                    "fontSize": 20,
                                                    "fontWeight": "800",
                                                    "grow": 1
                                                },
                                                {
                                                    "type": "Text",
                                                    "text": "${DS_Van.updatedLabel || 'Waiting'}",
                                                    "fontSize": 12,
                                                    "color": "#9ab5a8"
                                                }
                                            ],
                                            "width": "100%",
                                            "justifyContent": "spaceBetween"
                                        },
                                        {
                                            "type": "Text",
                                            "text": "${DS_Van.displayTemperature || '—'}",
                                            "fontSize": "${viewport.width < 400 ? 52 : 54}",
                                            "fontWeight": "900",
                                            "letterSpacing": -2
                                        },
                                        {
                                            "type": "Text",
                                            "text": "Low ${DS_Van.displayLow || '—'}   ·   High ${DS_Van.displayHigh || '—'}",
                                            "fontSize": 13,
                                            "color": "#9ab5a8"
                                        },
                                        {
                                            "type": "Text",
                                            "when": "${DS_Van.alarmActive}",
                                            "text": "${DS_Van.alarmLabel}",
                                            "fontSize": 14,
                                            "fontWeight": "900",
                                            "color": "#ffb4a9"
                                        }
                                    ]
                                },
                                "spacing": 8
                            }
                        ]
                    },
                    {
                        "type": "TouchWrapper",
                        "onPress": [
                            {
                                "type": "SendEvent",
                                "arguments": [
                                    "openHistory"
                                ],
                                "flags": {
                                    "interactionMode": "STANDARD"
                                }
                            }
                        ],
                        "accessibilityLabel": "Open Box Truck 24-hour temperature history",
                        "item": {
                            "type": "Text",
                            "text": "Box truck history  ↗",
                            "fontSize": 14,
                            "fontWeight": "700",
                            "color": "#9ab5a8",
                            "textAlign": "right",
                            "paddingTop": 4,
                            "paddingBottom": 4
                        }
                    }
                ]
            }
        }
    }
}
