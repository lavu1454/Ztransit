ZTRANSIT CLEARWAY
=================

Production-Quality UI/UX Redesign, Accessibility, and Sophisticated Interaction System
--------------------------------------------------------------------------------------

### ROLE

Act as a senior product designer, senior frontend engineer, accessibility specialist, and motion-design engineer.

You are working on ZTransit, an existing real Chennai public-transport application.

Your task is to redesign and enhance the EXISTING application into a polished, production-quality public-facing transit product while preserving every existing functional capability.

This is NOT:

*   A static UI mockup.
    
*   A student-project dashboard.
    
*   A template-based redesign.
    
*   A new application built from scratch.
    
*   A simplified replacement of the existing product.
    
*   An animation showcase disconnected from real transit functionality.
    

The final product must remain the same working ZTransit application, with a significantly better visual experience, usability, accessibility, responsive behavior, and carefully designed interactive motion.

1\. MANDATORY REPOSITORY INSPECTION BEFORE EDITING
==================================================

Before changing any code, inspect the existing repository thoroughly.

Identify:

*   Frontend framework and build system.
    
*   Existing routes and page structure.
    
*   All existing components.
    
*   State-management approach.
    
*   Existing API clients and request flows.
    
*   Backend endpoints consumed by the frontend.
    
*   Database interactions and data models.
    
*   Journey-planning workflow.
    
*   Route, stop, timetable, alerts, and realtime modules.
    
*   Existing map implementation and map libraries.
    
*   Existing CSS, themes, design tokens, and component styles.
    
*   Existing authentication or user settings, if any.
    
*   Existing language support.
    
*   Existing loading, error, empty, offline, and partial-data states.
    
*   Existing automated tests.
    
*   Existing keyboard and accessibility support.
    
*   Existing animation libraries or interaction patterns.
    
*   Existing features that may not be immediately visible from the homepage.
    

Create a feature inventory showing:

1.  Feature/page name.
    
2.  Existing route or component.
    
3.  Existing frontend implementation.
    
4.  Backend/API dependencies.
    
5.  Current interaction or state flow.
    
6.  Existing test coverage.
    
7.  Whether it is confirmed working, partially working, or unverified.
    

Provide a concise repository inspection report BEFORE editing.

Do not assume that a feature is unused simply because it is not visible in the initial screen.

If a component, route, state flow, or backend dependency is unclear, investigate it before changing anything.

If an implementation decision could break existing behavior, STOP and explain the risk before proceeding.

2\. ABSOLUTE FUNCTIONAL PRESERVATION RULES
==========================================

These rules override all visual redesign preferences.

Preserve the existing application
---------------------------------

*   Preserve every existing working page and route.
    
*   Preserve every existing working API integration.
    
*   Preserve every existing request parameter and response-processing flow.
    
*   Preserve existing state-management behavior.
    
*   Preserve existing database logic and data models.
    
*   Preserve existing journey-planning logic.
    
*   Preserve existing transit-source attribution and freshness timestamps.
    
*   Preserve existing route and stop identifiers.
    
*   Preserve existing error-handling and fallback behavior.
    
*   Preserve all existing working controls and their actions.
    
*   Preserve existing tests and their intended coverage.
    
*   Preserve existing user workflows, even if their UI changes.
    

Prohibited changes
------------------

DO NOT:

*   Rewrite the backend.
    
*   Rewrite API integrations.
    
*   Rewrite database logic.
    
*   Change external API endpoints or authentication.
    
*   Replace existing data sources.
    
*   Remove features because they are difficult to redesign.
    
*   Replace real functionality with static mock data.
    
*   Replace real journeys with hardcoded examples.
    
*   Invent buses, routes, stops, times, fares, alerts, or locations.
    
*   Show unavailable realtime data as LIVE.
    
*   Change existing business logic to make an animation easier.
    
*   Rename or remove existing routes without explicit necessity and approval.
    
*   Replace working components with simplified placeholders.
    
*   Remove existing functionality to achieve a cleaner layout.
    
*   Introduce unnecessary libraries or dependencies.
    
*   Modify existing tests merely to make them pass.
    
*   Suppress warnings, failures, or test errors without investigating them.
    
*   Make unrelated refactoring changes.
    

The redesign should primarily modify frontend presentation, reusable UI components, styles, accessibility, and interaction behavior.

If a frontend component must be adapted to preserve an existing data flow, do so minimally and explain the change.

If any new backend information is needed for an interaction, do not silently modify the backend. First determine whether the existing frontend response already provides the required data. If not, document the limitation and ask for approval before changing backend contracts.

Existing functionality is the source of truth
---------------------------------------------

The new UI must use the actual data and state already supplied by ZTransit.

Every new interaction must be connected to an existing real feature or be clearly identified as an optional enhancement.

Do not create fake functionality just to satisfy the visual design.

3\. IMPLEMENTATION WORKFLOW
===========================

Work in controlled phases.

Phase 0: Inspection and baseline
--------------------------------

*   Inspect the repository.
    
*   Build a feature inventory.
    
*   Identify the existing architecture.
    
*   Identify current design inconsistencies.
    
*   Identify existing build and test commands.
    
*   Run the current build and tests if possible.
    
*   Record the real baseline output.
    
*   Identify any pre-existing failures before making changes.
    
*   Report the findings before editing.
    

Do not claim that existing features work unless they have been verified.

Phase A: Design tokens and base components
------------------------------------------

*   Define the Clearway design tokens.
    
*   Introduce reusable styling and component conventions.
    
*   Update typography, colors, buttons, inputs, badges, panels, cards, and navigation.
    
*   Preserve existing props, callbacks, event handlers, and data bindings.
    
*   Do not change business logic.
    
*   Run the build and relevant tests.
    

Phase B: Journey planner and map
--------------------------------

*   Redesign the existing journey-planning screen.
    
*   Improve origin and destination inputs.
    
*   Improve search suggestions and selection feedback.
    
*   Improve map and panel layout.
    
*   Improve journey cards and selected-route visualization.
    
*   Connect existing selection state across the planner, map, and route details.
    
*   Preserve existing journey search and API behavior.
    
*   Add motion only where it enhances an existing interaction.
    
*   Run the build and relevant tests.
    

Phase C: Routes, stops, schedules, vehicles, and alerts
-------------------------------------------------------

*   Redesign existing route details.
    
*   Redesign stop information and departure boards.
    
*   Improve realtime vehicle panels.
    
*   Improve alerts and disruption information.
    
*   Improve data freshness and source indicators.
    
*   Preserve every existing data-processing workflow.
    
*   Do not invent missing information.
    
*   Run the build and relevant tests.
    

Phase D: Sophisticated motion and interaction enhancements
----------------------------------------------------------

*   Introduce the opening brand animation.
    
*   Improve existing map and journey interactions.
    
*   Introduce subtle route-selection transitions.
    
*   Improve panel expansion, stop highlighting, and live-data indicators.
    
*   Add optional journey-progress interactions only if supported by existing data.
    
*   Ensure all new interactions are connected to actual application state.
    
*   Run the build and relevant tests.
    

Phase E: Accessibility, responsive behavior, and visual polish
--------------------------------------------------------------

*   Implement keyboard accessibility.
    
*   Verify contrast.
    
*   Verify reduced-motion support.
    
*   Verify desktop, tablet, and mobile layouts.
    
*   Verify loading, empty, error, offline, and partial-data states.
    
*   Check all controls and navigation.
    
*   Run the complete build and test suite.
    

Phase F: Final verification
---------------------------

*   Compare the redesigned application with the initial feature inventory.
    
*   Confirm all existing features remain present.
    
*   Confirm existing backend and API code were not modified.
    
*   Confirm all existing workflows still work.
    
*   Report all tests, builds, and verification results honestly.
    
*   List any unverified features or remaining limitations.
    

Do not claim successful verification unless the command or test was actually executed.

4\. DESIGN IDENTITY: ZTRANSIT CLEARWAY
======================================

Product personality
-------------------

The interface must feel:

*   Calm.
    
*   Modern.
    
*   Premium but approachable.
    
*   Trustworthy.
    
*   Visually distinctive.
    
*   Comfortable for extended use.
    
*   Highly readable.
    
*   Practical for real commuters.
    
*   Clear in bright outdoor conditions.
    
*   Suitable for professional product review.
    

The application should feel like a credible public transit product, not an ordinary admin dashboard.

Design philosophy
-----------------

Clarity over decoration.

The transit information must remain the visual priority.

Use:

*   Thoughtful spacing.
    
*   Strong typography.
    
*   Consistent component hierarchy.
    
*   Clear visual grouping.
    
*   Refined iconography.
    
*   Restrained accents.
    
*   Smooth but subtle transitions.
    
*   Neutral map presentation.
    
*   Meaningful information density.
    

Avoid:

*   Excessive gradients.
    
*   Glassmorphism.
    
*   Heavy shadows.
    
*   Neon colors.
    
*   Excessive bright accents.
    
*   Oversized decorative illustrations.
    
*   Giant empty hero sections.
    
*   Excessive rounded cards.
    
*   Generic dashboard layouts.
    
*   Decorative charts without meaningful data.
    
*   Unnecessary visual effects.
    
*   Constantly animated elements.
    
*   Giant pill-shaped buttons everywhere.
    

Card and panel corner radius should generally remain between 8px and 12px.

Use thin borders and at most one subtle shadow level.

5\. DESIGN TOKENS
=================

Define the design system once using reusable CSS variables or the project's existing equivalent.

Do not scatter arbitrary hex values throughout components.

Clearway light theme
--------------------

:root {--navy: #17324D;--blue: #2457A7;--teal: #087E8B;

\--bg: #F6F8FA;--surface: #FFFFFF;

\--ink: #253247;--muted: #5C6B7A;

\--divider: #DCE3EA;--control-border: #7A8799;

\--live: #166534;--live-bg: #E7F5EC;

\--warn: #9A5700;--warn-bg: #FDF1DC;

\--error: #B42318;--error-bg: #FDECEA;

\--unavail: #4A5565;--unavail-bg: #EEF1F5;

\--info: #2457A7;--info-bg: #E8EFFA;}

Color usage rules
-----------------

*   Mist and white should dominate the interface.
    
*   Navy should be used for branding, major navigation, and important structural elements.
    
*   Blue should represent the primary action or selected state.
    
*   Teal should be a limited secondary accent.
    
*   Red should ONLY indicate actual disruption, error, or urgent warning.
    
*   Do not use red as the brand color or general primary button color.
    
*   Selected navigation items must use a thick indicator bar and bold label. Color alone is insufficient.
    
*   Keep status colors consistent across maps, cards, panels, and lists.
    
*   Avoid placing small teal text directly on the Mist background.
    
*   Avoid placing text directly on navy unless the contrast has been verified.
    
*   Never communicate important information through color alone.
    

Dark theme
----------

Implement a complete dark theme using semantic tokens.

Base values:

\--bg: #0F1623;--surface: #172033;--ink: #E6EBF2;--muted: #9AA8BC;

Do not simply invert the light theme.

Create dark-theme equivalents for:

*   Primary and secondary buttons.
    
*   Cards and panels.
    
*   Borders.
    
*   Form controls.
    
*   Focus rings.
    
*   Live, warning, error, unavailable, and information states.
    
*   Selected route and map markers.
    
*   Text and icon colors.
    

Verify contrast in dark mode separately.

If the application already contains theme settings, preserve and integrate with them. If no theme mechanism exists, add a simple accessible light/dark toggle without modifying backend logic.

6\. ACCESSIBILITY AND CONTRAST
==============================

Use WCAG 2.2 AA as the accessibility target.

Minimum targets:

*   Normal text contrast: 4.5:1.
    
*   Large text contrast: 3:1.
    
*   Meaningful UI component boundaries, icons, and focus indicators: 3:1 against adjacent colors.
    

Create a contrast verification script or automated check that tests all intended semantic token combinations in both light and dark themes.

The script must:

*   Calculate actual contrast ratios.
    
*   Check primary and secondary text against their intended backgrounds.
    
*   Check button text against button backgrounds.
    
*   Check status text against status backgrounds.
    
*   Check borders and focus indicators against adjacent surfaces.
    
*   Identify failing combinations.
    
*   Report the actual measured ratios.
    

Do not assume that an entire palette is accessible merely because selected colors pass.

Never use opacity in a way that reduces important text or controls below the required contrast.

7\. TYPOGRAPHY
==============

Use Inter as the main interface font.

Preferred stack:

Inter, "Noto Sans Tamil", system-ui, sans-serif.

Support both Tamil and English text without clipping, missing glyphs, or incorrect line heights.

If self-hosting Inter is practical, use it. Otherwise, use the project's existing font-loading approach or a reliable font source.

Typography scale
----------------

*   Page title: 28–32px, weight 600.
    
*   Section heading: 20–24px, weight 600.
    
*   Journey destination: 18px, weight 600.
    
*   Body text: 16px, line-height approximately 1.6.
    
*   Buttons: 15–16px, weight 500.
    
*   Secondary text: 14px.
    
*   Labels: 13px, weight 500, non-critical use only.
    

Never use tiny text for:

*   Arrival or departure times.
    
*   Route numbers.
    
*   Important service information.
    
*   Data freshness.
    
*   Status labels.
    
*   Errors or warnings.
    

Use rem units where appropriate.

Apply font-variant-numeric: tabular-nums to:

*   Times.
    
*   Countdown displays.
    
*   Route numbers.
    
*   Duration values.
    
*   Realtime update timestamps.
    

Maintain clear hierarchy and avoid excessive font-weight variations.

8\. REUSABLE TRANSIT DATA-STATUS SYSTEM
=======================================

Create or adapt a reusable StatusBadge component.

Preserve existing status fields and data mappings.

Every status must include:

*   A meaningful color.
    
*   An appropriate icon.
    
*   A visible text label.
    
*   Source information when available.
    
*   Freshness timestamp when available.
    

Supported status presentation:

LIVE:

*   Green status.
    
*   Subtle pulse dot only while actual realtime updates are arriving.
    
*   Label: LIVE · updated Ns ago.
    

PREDICTED:

*   Blue status.
    
*   Label: PREDICTED.
    
*   Clearly distinguish predictions from confirmed observations.
    

SCHEDULED:

*   Neutral information styling.
    
*   Clock icon.
    
*   Label: SCHEDULED.
    

STALE:

*   Warning styling.
    
*   Label: STALE · last seen X min ago.
    

UNAVAILABLE:

*   Neutral unavailable styling.
    
*   Label: UNAVAILABLE.
    

UNMATCHED:

*   Neutral unavailable styling.
    
*   Label: NOT MATCHED TO TRIP.
    

DELAY:

*   Warning styling.
    
*   Show actual delay information only when provided by the source.
    

DISRUPTION:

*   Error styling.
    
*   Alert icon.
    
*   Show actual source-provided disruption information.
    

Do not fabricate update intervals, timestamps, or delay values.

If source information is missing, clearly state that the source or freshness is unavailable.

9\. PRIMARY UX WORKFLOW
=======================

Preserve and redesign the existing connected workflow:

Search → Journey Options → Selected Journey → Route Details → Stops → Live Vehicles / Schedule → Alerts.

The selected journey must remain shared state across existing connected modules.

Examples:

*   Selecting a journey card highlights its route on the map.
    
*   Clicking a map stop highlights the matching stop in the route list.
    
*   Selecting a vehicle opens its actual information panel.
    
*   Changing origin or destination updates the relevant results through the existing planner.
    
*   Returning from route details preserves the user's search context where the current app already supports it.
    

Do not introduce duplicate independent selection state if the current application already has a shared state flow.

Journey planner
---------------

The planner should provide a clear and intuitive interface for:

*   Origin.
    
*   Destination.
    
*   Search suggestions.
    
*   Swap origin/destination.
    
*   Existing use-my-location functionality, if supported.
    
*   Depart-now / leave-at / arrive-by options, if supported by the current planner.
    
*   Clear search and retry behavior.
    

Do not add nonfunctional controls.

If any listed control is not supported by the existing backend, either connect it through existing supported functionality or clearly report the limitation rather than displaying a fake control.

Journey cards
-------------

Each actual journey card should clearly display the available information:

*   Departure.
    
*   Arrival.
    
*   Duration.
    
*   Transfers.
    
*   Walking segments.
    
*   Service type.
    
*   Status.
    
*   Relevant source/freshness information.
    

Use distinct line styles for journey legs:

*   Walking: dashed.
    
*   Bus: solid route color.
    
*   Metro: distinct solid route color or visual treatment.
    
*   Transfer: clear connection marker.
    

Do not invent missing journey details.

Map
---

*   Use a neutral grey basemap.
    
*   Keep road and landmark detail visually subdued.
    
*   Use distinct non-red route colors.
    
*   Highlight the selected route.
    
*   Use readable actual stop markers.
    
*   Display real vehicles only.
    
*   Provide accessible marker descriptions.
    
*   Keep attribution visible.
    
*   Preserve the existing map library, data flow, and map interactions.
    

10\. SOPHISTICATED, DISTINCTIVE MOTION AND INTERACTION SYSTEM
=============================================================

Create a coherent motion system called:

"ZTransit: The Journey Begins"

Motion should communicate state, orientation, and progress.

It must never obscure important transit information, block the app, or simulate real-world movement without evidence.

A. Signature opening animation
------------------------------

Create a minimal and elegant first-visit opening experience.

Sequence:

1.  Mist background fades in.
    
2.  ZTransit logo appears using a subtle opacity and scale transition.
    
3.  A minimal illustrated city bus glides along a curved teal route line.
    
4.  The route line reveals a destination marker.
    
5.  The destination marker transitions into the actual journey planner interface.
    
6.  The planner becomes usable.
    

Duration: approximately 1.5–2 seconds.

Requirements:

*   Provide an immediately available Skip option.
    
*   Do not delay application initialization.
    
*   Do not block API requests.
    
*   Do not block keyboard input.
    
*   Do not prevent navigation.
    
*   Do not replay the full intro on every visit.
    
*   Use a short subtle transition on subsequent visits.
    
*   If the user prefers reduced motion, use a simple fade or skip the animation entirely.
    
*   The app must remain usable if the animation fails.
    
*   Do not create a fake bus tracking animation during the intro.
    

The opening animation should be brand storytelling, not a loading screen.

B. Living Route
---------------

When a user selects an actual journey:

*   Animate the selected route line onto the map.
    
*   Reveal actual stop markers progressively.
    
*   Distinguish bus, Metro, and walking segments.
    
*   Preserve the selected journey's real route geometry.
    
*   Show a subtle selected-route highlight.
    
*   Keep alternative routes visually quieter.
    

Use a route drawing animation of approximately 500–900ms.

If route geometry is missing, use a simple selection highlight instead of fabricating a path.

C. Live Bus Glide
-----------------

When actual realtime vehicle positions are available:

*   Smoothly interpolate marker movement between consecutive actual observations.
    
*   Use only verified source positions.
    
*   Preserve the actual received observation timestamps.
    
*   Display the data source and freshness.
    
*   Avoid animation that makes a stale bus appear live.
    
*   Do not extrapolate indefinitely beyond the actual data.
    
*   Do not invent speed, heading, arrival, or location.
    
*   If a vehicle has not received a new valid observation, stop the live pulse and show its correct status.
    
*   If the feed is stale or unavailable, do not animate the vehicle marker as though it is moving.
    

Smooth interpolation is a visual presentation of received observations, not a replacement for actual GPS data.

D. Journey Card Transformation
------------------------------

When a user selects an existing journey result:

*   Transition the selected card into a detailed itinerary panel.
    
*   Reveal actual journey legs and available stop information.
    
*   Show walking, bus, Metro, and transfer segments.
    
*   Preserve origin, destination, and journey selection.
    
*   Keep an intuitive Back / Collapse interaction.
    
*   Maintain keyboard focus and screen-reader context.
    
*   Avoid layout jumps and excessive movement.
    

Suggested duration: 250–300ms.

Do not replace the existing journey details page or remove its functionality.

E. Arrival Countdown
--------------------

If valid departure information is available:

*   Display a readable countdown or departure time.
    
*   Use tabular numerals.
    
*   Update the countdown from the actual departure/prediction source.
    
*   Distinguish scheduled and predicted times.
    
*   Use a subtle visual state change as departure approaches.
    
*   Avoid flashing, bouncing, or rapidly changing animations.
    

If a valid countdown cannot be calculated, display the available departure time instead.

Never invent an ETA.

F. Stop Spotlight
-----------------

When a user selects an actual stop:

*   Highlight its map marker.
    
*   Highlight its corresponding list item.
    
*   Open its existing stop information panel.
    
*   Use a short subtle visual emphasis.
    
*   Preserve shared stop selection state.
    

Avoid flashing or repeatedly pulsing markers.

G. Transit Pulse
----------------

Create a subtle animated signal indicator for genuine realtime activity.

The indicator may pulse only when the application is successfully receiving valid realtime updates.

When updates stop or the feed becomes stale:

*   Stop the pulse.
    
*   Change the status.
    
*   Display the actual last update information.
    
*   Do not continue presenting the feed as LIVE.
    

The indicator must reflect backend data status, not a decorative timer.

H. Follow My Journey
--------------------

If the existing data model and backend provide enough information, enhance the journey interface with a Follow Journey interaction.

The view may display:

*   Actual selected journey.
    
*   Journey stop timeline.
    
*   Completed stops, if reliably known.
    
*   Current or next stop, if reliably known.
    
*   Remaining itinerary.
    
*   Route map.
    
*   Source and freshness information.
    

If only scheduled information is available:

*   Present it as scheduled journey guidance.
    
*   Do not claim live vehicle tracking.
    
*   Do not invent the current position or completed stops.
    

If the existing backend cannot support reliable journey progress, do not change backend logic to force this feature into the application. Document the limitation and preserve the existing journey workflow.

I. Search and panel transitions
-------------------------------

Add subtle interactions to existing controls:

*   Search focus state.
    
*   Suggestion selection.
    
*   Origin/destination swap.
    
*   Journey selection.
    
*   Panel expansion and collapse.
    
*   Map/list switching.
    
*   Route and stop selection.
    
*   Alert panel opening.
    
*   Retry actions.
    

Transitions should improve orientation and feedback without slowing down users.

11\. MOTION DESIGN TOKENS
=========================

Use a small consistent motion system.

Suggested timings:

*   Button press feedback: 100–150ms.
    
*   Hover/focus feedback: 120–160ms.
    
*   Small UI transitions: 150–200ms.
    
*   Tab and selection transitions: 150–220ms.
    
*   Panel expansion: 250–300ms.
    
*   Journey card transformation: 250–300ms.
    
*   Route drawing: 500–900ms.
    
*   Brand intro: 1.5–2 seconds.
    

Use consistent easing such as a smooth ease-out curve.

Avoid:

*   Constant bouncing.
    
*   Excessive parallax.
    
*   Giant animated backgrounds.
    
*   Long onboarding sequences.
    
*   Unnecessary spinning icons.
    
*   Animating every card on every refresh.
    
*   Continuous marker motion without new observations.
    
*   Animations that prevent users from interacting with the app.
    

Honor prefers-reduced-motion.

Provide an option to disable nonessential decorative motion if a settings mechanism exists or can be added safely without changing backend behavior.

Ensure keyboard interactions remain immediate even when visual transitions occur.

12\. RESPONSIVE DESIGN
======================

Preserve all current responsive behavior while improving it.

Desktop
-------

*   Split-pane layout with journey panel and map.
    
*   Clear information hierarchy.
    
*   Readable route cards.
    
*   No unnecessarily large empty space.
    
*   Appropriate use of screen width.
    
*   Easy map/list interaction.
    

Tablet
------

*   Responsive planner/map split or adaptable panels.
    
*   Maintain readable card width.
    
*   Keep journey details visible without unnecessary scrolling.
    

Mobile
------

*   Compact journey planner.
    
*   Bottom sheet over the map where suitable.
    
*   Accessible map controls.
    
*   Clear navigation.
    
*   Readable route cards.
    
*   Touch-friendly stop and vehicle selection.
    
*   Avoid tiny text or overcrowded cards.
    

Test:

*   360px width.
    
*   390px width.
    
*   768px width.
    
*   1024px width.
    
*   1280px width.
    
*   1440px width.
    

Do not hide existing features merely to simplify the mobile layout.

13\. ACCESSIBILITY
==================

Implement or preserve:

*   Full keyboard navigation.
    
*   Visible focus ring.
    
*   Skip link.
    
*   Semantic HTML.
    
*   Accessible labels for all form controls.
    
*   Appropriate ARIA roles.
    
*   aria-live for important status changes.
    
*   Keyboard-operable map and journey controls wherever supported by the existing map library.
    
*   Reduced-motion support.
    
*   Correct focus management during panel transitions.
    
*   Adequate text contrast.
    
*   Adequate component-boundary contrast.
    
*   Touch targets at least 44px, preferably 48px in mobile-oriented layouts.
    
*   At least 8px spacing between separate touch targets.
    
*   Tamil and English text support.
    
*   Clear loading, empty, error, offline, and partial-data messages.
    

Focus indicator:

*   2px visible ring.
    
*   Appropriate contrast against adjacent surfaces.
    
*   Offset from the control boundary.
    
*   Use blue or another verified accessible focus color.
    

Do not use color alone to convey live, warning, disruption, or unavailable states.

14\. REAL DATA AND STATE REQUIREMENTS
=====================================

Preserve the existing data integrity guarantees.

Every data-driven UI component must use actual backend data.

Maintain clear distinctions between:

*   LIVE.
    
*   PREDICTED.
    
*   SCHEDULED.
    
*   STALE.
    
*   UNAVAILABLE.
    
*   UNMATCHED.
    

The frontend must preserve existing source attribution and freshness timestamps.

Never:

*   Invent a vehicle marker.
    
*   Invent a departure countdown.
    
*   Invent a route.
    
*   Invent a stop.
    
*   Invent a fare.
    
*   Invent a disruption alert.
    
*   Display stale information as live.
    
*   Display an unavailable feed as successfully connected.
    
*   Use hardcoded transit examples as production content.
    

Provide appropriate states:

*   Skeleton loading.
    
*   Empty results.
    
*   Request error.
    
*   Retry.
    
*   Offline banner.
    
*   Partial data.
    
*   Stale data.
    
*   Unavailable realtime information.
    

Preserve existing caching, polling intervals, rate-limit handling, and backend fallbacks.

Do not change them merely to make the frontend appear more responsive.

15\. ENGINEERING REQUIREMENTS
=============================

*   Inspect existing frontend architecture before implementation.
    
*   Reuse existing components and libraries where suitable.
    
*   Do not rewrite backend logic.
    
*   Do not rewrite API integrations.
    
*   Do not rewrite database code.
    
*   Do not replace existing tests.
    
*   Do not change package versions unnecessarily.
    
*   Do not add heavyweight dependencies without a clear reason.
    
*   Use CSS transitions or the existing animation library where practical.
    
*   Keep animations performant.
    
*   Use reusable components.
    
*   Use centralized theme tokens.
    
*   Avoid duplicated styling logic.
    
*   Avoid unnecessary rerenders.
    
*   Preserve the current state-management approach.
    
*   Preserve existing API contracts.
    
*   Preserve all existing application routes.
    
*   Ensure all new controls have actual working handlers.
    
*   Ensure animation failure never breaks application functionality.
    

If any existing code must be changed beyond presentation or interaction handling, explain why before making the change.

16\. VERIFICATION AND REPORTING
===============================

After implementation, verify the application honestly.

Build and tests
---------------

Run the actual existing build command.

Run the actual existing test suite.

Report:

*   Command executed.
    
*   Actual result.
    
*   Number of passed tests.
    
*   Number of failed tests.
    
*   Any pre-existing failures.
    
*   Any new failures.
    
*   Any unverified features.
    

Do not claim that a test passed if it was not executed.

Feature preservation
--------------------

Compare the final application against the original feature inventory.

Confirm:

*   Existing routes remain present.
    
*   Existing API integrations remain present.
    
*   Existing backend endpoints remain unchanged.
    
*   Existing data flows remain intact.
    
*   Existing state transitions remain intact.
    
*   Existing journey planner remains functional.
    
*   Existing map behavior remains functional.
    
*   Existing schedule, stop, route, vehicle, and alert features remain functional.
    
*   Existing source attribution and freshness information remain visible.
    
*   Existing tests remain intact.
    

If any feature was affected, report it explicitly.

Visual and accessibility checks
-------------------------------

Verify:

*   Contrast ratios for the token system.
    
*   Light theme.
    
*   Dark theme.
    
*   Keyboard-only navigation.
    
*   Focus visibility.
    
*   Reduced-motion mode.
    
*   360px, 390px, 768px, 1024px, 1280px, and 1440px layouts.
    
*   Loading state.
    
*   Error state.
    
*   Offline state.
    
*   Partial-data state.
    
*   Realtime stale/unavailable state.
    
*   Tamil and English text rendering.
    
*   All buttons and controls.
    
*   No overflow or clipping.
    
*   No fake transit information.
    
*   Animation performance.
    

Real journey verification
-------------------------

Walk through one genuine end-to-end journey using actual data.

Verify:

1.  Search origin and destination.
    
2.  Receive actual journey results.
    
3.  Select a real journey.
    
4.  See the corresponding route on the map.
    
5.  Open the journey details.
    
6.  Select an actual stop.
    
7.  Display its actual information.
    
8.  Check realtime vehicle information if available.
    
9.  Confirm that unavailable realtime data is not represented as live.
    
10.  Return to the planner without losing required context.
    

Report the actual journey and the real source data used. Do not hardcode or fabricate an example to make the test succeed.

17\. FINAL DELIVERABLES
=======================

Provide:

1.  Repository inspection report.
    
2.  Original feature inventory.
    
3.  Design token implementation.
    
4.  Updated reusable UI components.
    
5.  Redesigned existing application screens.
    
6.  Implemented motion and interaction system.
    
7.  Updated responsive behavior.
    
8.  Accessibility implementation.
    
9.  Contrast verification script and measured results.
    
10.  Actual build output.
    
11.  Actual test results.
    
12.  List of modified files.
    
13.  Confirmation of whether backend files were changed.
    
14.  Confirmation that existing workflows were preserved.
    
15.  Screenshots or recording of the actual application.
    
16.  Description of which animations are decorative and which are connected to real transit data.
    
17.  Remaining limitations and unverified features.
    

Do not create a separate mockup or substitute application.

The final deliverable must be the EXISTING ZTransit application, redesigned and enhanced while preserving its functionality.

FINAL PRIORITY
==============

Functional preservation comes first.

Real transit data integrity comes second.

Accessibility and user clarity come third.

Visual quality and motion polish come fourth.

If any visual or animation request conflicts with existing working functionality, real data integrity, or accessibility, preserve the functionality and explain the conflict.

The goal is to make ZTransit feel like a beautiful, reliable, real-world public transport product without breaking a single existing feature.