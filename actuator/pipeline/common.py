"""Shared facts about the actuator CAD export."""
import numpy as np

# The actuator's rotation axis runs along assembly +Y through this point (mm). Everything the
# viewer loads is shifted so the axis passes through the origin.
AXIS = np.array([65.25, 0.0, -0.06])

# Parts that are 3D printed: these get sliced and drawn from their toolpaths.
PRINTED = ["Motor Housing", "Motor Adapter", "Sun Gear", "Planet Gear", "Planet Gear (1)", "Planet Gear (3)",
           "Ring Segment", "Carrier Top", "Carrier Bottom", "End Cap", "End Connector", "Magnet Holder",
           "Odrive Cover"]

# Onshape exported the gearbox twice at the same place; these are the second copies.
DUPLICATES = ["Planet Gear (2)", "Planet Gear (4)", "Planet Gear (5)", "Sun Gear (1)", "Ring Segment (1)",
              "Carrier Top (1)", "Carrier Bottom (1)"]

# Placeholder solid for the output bearing; the viewer draws a real 61812 bearing instead.
BEARING_PLACEHOLDER = "Part 73"


def unplaced(name):
    """Standard-content spacers ("1 (n)") and the brake resistor ("Document (n)") were exported
    at their own origin instead of their assembly position, so they can't be placed."""
    return name == "1" or name.startswith(("1 (", "Document"))


def slug(name):
    return name.lower().replace(" ", "-").replace("(", "").replace(")", "")
