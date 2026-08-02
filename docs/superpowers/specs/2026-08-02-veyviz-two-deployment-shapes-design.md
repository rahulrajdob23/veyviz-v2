# Veyviz in two shapes, from one app

Design spec for the product owner. Written 2026-08-02.

**Status: design.** Nothing here is deployed and nothing a customer can see has changed. One
foundation piece has been built and is described honestly in the next section. This document
exists so you can make about a dozen decisions; where a decision is yours, it is marked
**OPEN** with your name on it and I have deliberately not picked for you.

---

## Where this actually stands today

Put first, and put bluntly, because status in this work has been reported to you too
optimistically twice already.

**What a customer could see or use: nothing.** Not one screen has changed. There is no way to
add a box, and no box to add.

**What is built, tested, and completely invisible.** There is a foundation layer inside the app
that can hold several servers at once and move between them safely. When it is told to move, it
destroys the sign-in of the place being left — the stored sign-in, the separate
fingerprint-unlock copy of it, the cached lists, the live video already on screen — before the
app points anywhere new, and it refuses to move at all if any of that fails to clear. It has its
own tests and they pass — 15 of 15, run here on 2026-08-02, covering exactly those behaviours.
**But no screen anywhere calls it.** No "Add a place" button, no list, no switcher, nothing. An
app built from this tree behaves exactly as it did before: it talks to the one address baked in
when the app was built, and nothing else. In product terms, **a customer cannot add a box
today**, and this work changed nothing they can reach.

Two honest caveats on that foundation, both spelled out in section 2: a switch clears the
sign-in but leaves four smaller saved items on the phone, and the tests that pass are the ones
written for this layer alone — the app's full test suite and its automatic check were not
re-run for this document.

**What exists as files but has never once been run:** the box software package under
`deploy/onprem/`. It is a set of instructions and settings written from the software as it
stands. Nobody has installed it on any machine. Its own first page says so, and says the phone
app cannot connect to a box yet.

**What is written down and not started:** everything else in this document. Sections 3 to 8 are
proposals and open questions, not work in progress.

---

**Five things in the first draft of this document were wrong, and are corrected in place.**
They are marked **CORRECTION** where they appear, because you read the first version and
should be able to see exactly what changed rather than quietly getting a different document.
**A second review then found four further statements that claimed more than is true**, and
those are corrected in place as well — in section 2 (what a switch actually clears, and the
fact that nothing can start one), in section 7.4 (where the security checks live), and in
section 7.6 and the closing list (what the automatic check really proves).

1. **Relaying costs about half what I told you** — roughly 5 US cents per camera-hour and
   about $6 a month for a four-camera customer, not 11 cents and $13. The first figure was a
   guess at video quality; this one comes from our own measurements. (Section 3.)
2. **The phone app does have an automatic check on its code**, and it has had one since before
   this document was written. I said it had none. It is not a build of the app, and the
   correction itself overstated it once — see 7.6. (Sections 7.6 and the closing list.)
3. **The switch that looked like a head start on direct video is a trap** — turning it on
   would end live video on the phone rather than enable direct video. I described it as
   partly-done work. (Section 3.)
4. **Ten guards stop the app talking to a box, not three.** That makes the first build item
   larger than I made it look. (Section 7.4.)
5. **Switching between saved places would sign you out of the one you left.** I described the
   opposite. The first correction then made a second mistake, describing this in the present
   tense as if it were happening — nothing in the app can start a switch. (Section 2.)

**What this covers.** How the Veyviz phone app can serve two ways of buying Veyviz — the
cloud service we sell today, and a small computer a customer buys once and puts in their
own building — without becoming two phone apps.

**One term, defined once, used throughout.** The **box** means the small PC or mini-PC the
customer buys, plugs in at home or at their shop, and which runs Veyviz for them. That is
the whole jargon budget for the first three sections.

---

## 1. The two shapes, and the one thing that stays identical

### The two shapes

**Cloud-hosted.** What we sell today. The cameras talk to our servers in Google's data
centre, and the customer's phone talks to our servers. The customer pays every month. Sold
to enterprises who expect that.

**On-prem box.** The customer buys a small computer once. It sits in their house or shop.
The cameras talk to it. Their phone talks to it. There is no monthly bill. This is how
UniFi Protect, Synology Surveillance Station and Hik-Connect are sold, and it is the shape
that reaches home users and mid-size businesses who will never sign a subscription.

### The one thing that must stay identical

**The server the app talks to, and the exact conversation it has with it.**

Not the app's screens. Not the features. Not the price. The _conversation_. When the app
asks "give me the list of cameras," the answer comes back in the same shape whether the
answer came from a data centre in Mumbai or a mini-PC in a cupboard in Kochi. When the app
asks "start live video on camera 3," it asks the same way.

This is already true and already enforced. In both shapes the phone talks to one component
we call the gateway, and only to that. The phone never talks to the AI service, never talks
to the camera connector, never talks to the video server directly. You set that boundary
and it holds in both shapes without change. On the box, the gateway is simply running on
the box instead of in the cloud.

### Why one app beats several

Four reasons, in order of how much they cost us if we get this wrong.

**A second app is a second everything, forever.** A second Play Store listing, a second
Apple review each release, a second set of screenshots, a second support queue, a second
crash report stream, a second signing key that must never be lost. That cost does not
appear on the day you ship. It appears every single release after, and it never stops.

**A customer who buys both would need two apps on one phone.** A business that has a box in
each of three shops and also buys our cloud service for the head office would install two
Veyviz apps, sign into them separately, and get notifications from both — with no way to
see all their sites in one place. That is a worse product than either shape alone.

**Every fix would need doing twice, and would drift.** Two apps that started identical do
not stay identical. Within six months one has a bug fix the other does not, and support
cannot answer "does your app do X" without first asking which app.

**The upgrade path disappears.** A home customer who outgrows their box and moves to cloud
should keep the same app, sign into the new place, and carry on. If cloud is a different
app, upgrading means uninstalling the thing they know.

**The cost of one app, stated honestly.** One app means the app must handle a server that
is sometimes unreachable, sometimes on a home network, sometimes missing features the
other shape has. That is real work. Sections 2, 3 and 4 are that work. It is smaller than
maintaining two apps, but it is not free and it is not one afternoon.

---

## 2. Finding the box, pairing with it, and holding more than one

### The rule

**Nobody ever types an IP address.** Not the customer, not the installer, not us on a
support call. If the design ever requires a human to read "192.168.1.50" off a screen and
type it into a phone, the design is wrong and must be redone. Home customers do not know
what that is, and the number changes on its own when the router restarts.

### How pairing works, as the customer experiences it

1. They plug the box in and turn it on.
2. They open the Veyviz app and tap "Add a place."
3. The app camera opens. They point it at the code on the box.
4. The app says "Found your Veyviz box. Name this place." They type "Home."
5. Done. It appears in their list.

That is the whole customer-visible flow, and it should stay that short.

### What the scanned code has to carry

Four things, and it is worth being precise because getting this list wrong means a second
round of hardware:

- **Which box this is** — a permanent identifier for that specific unit.
- **A one-time pairing secret** — proves the person scanning is standing in front of the
  box, and stops a neighbour pairing to it. Used once, then dead.
- **How to find it on the local network** — a name the box announces on the home network,
  so the app finds it even after the router changes its address.
- **The box's security fingerprint** — so the app can tell "this really is the box I
  scanned" and not something pretending to be it.

**OPEN DECISION — product owner: printed sticker or on-screen code?**
A sticker applied at manufacture is cheaper and works before the box has a display, but the
secret on it is fixed forever and anyone who photographs the sticker can pair. A code shown
on a screen the box drives (or on a web page the installer opens on the local network) can
rotate the secret and expire it in five minutes, but needs the box to have a way to show it.
Hik-Connect uses stickers. UniFi uses an on-screen code. This is a hardware and packaging
decision as much as a software one, so it is yours, and it should be made before any box
hardware is ordered.

### Holding more than one server

The app keeps a **list of places**. Each entry holds a name the customer chose and how to
reach that server. A place can be a box or it can be our cloud service — the app does not
treat cloud as special, it is just the entry that happens to point at our data centre.

The customer switches between places from one control at the top of the screen. Same
gesture as switching accounts in a banking app.

**Correction to earlier drafts of this document, twice over.** The first version said each
saved place also holds "that server's own saved sign-in." It does not. The correction to that
then made its own mistake: it described what happens on a switch in the present tense, as if
customers were doing it. They are not, and cannot. **Nothing in the app can start a switch.**
No screen, no button, no menu reaches the foundation layer at all — the four instructions it
offers (load the saved list, save a place, select a place, forget a place) have no caller
anywhere outside their own test file. So today, switching between places does not sign you out
of anything, because switching between places does not happen.

**What the foundation will do the day a screen calls it.** Selecting a different place destroys
the sign-in of the place being left, before the app points anywhere new: the stored sign-in,
the separate fingerprint-unlock copy of it (which on a phone with fingerprint enabled is the
only copy left), the cached lists, the live video already on screen, and any video handoffs
held in memory. If any one of those refuses to clear, the switch is refused and the app stays
where it was. That is deliberate — a sign-in issued by one server must never be presented to
another.

**Four smaller things saved on the phone are not cleared by that switch.** Better said here
than discovered later: the last site the person chose, any acknowledgements queued while
offline, any number-plate decisions queued the same way, and one pending notification tap.
Each of those is matched to a customer and an account **by name**, not by which server issued
it — so two places that happened to use the same customer and account names could see each
other's leftovers. Small, but real, and it should be closed before any customer holds two
places. (`apps/mobile/src/services/canonicalLocalState.ts`,
`mobileAlertAcknowledgementRuntime.ts`, `mobileLnprTriageRuntime.ts`,
`mobileNotificationTapRuntime.ts` — none of them registered to be cleared on a switch.)

**In customer terms, once this is put on screen:** a customer with a shop box and our cloud
service, switching between them, will have to type their password again each time. That is
safe, and it is annoying. It is the correct starting point and the wrong finishing point. The
code says as much itself, calling per-place sign-in storage a deferred upgrade rather than
something it does (`apps/mobile/src/services/mobileSessionRuntime.ts:84-85`).

**Named future upgrade — "stay signed in to each place."** Keep one sealed sign-in per
saved place, so switching is instant and signing out of one leaves the others alone. It is
a real piece of work, not a setting: each place's sign-in has to be stored and cleared
separately, and the "places never mix" rule below has to survive it. It is not a blocker
for a first box, and it should be scheduled before more than a handful of customers hold
two places.

**Three hard rules on that list, which are not negotiable and not up for design:**

**Places never mix.** Alerts from the shop box and alerts from the cloud service never
appear in the same list. Two places are two separate worlds. This is not a preference — the
whole platform is built on the rule that one customer's data can never appear in another
customer's view, and two places are, as far as the system is concerned, two customers. If
the app ever merges them into one feed, that rule is broken at the place it matters most.

**Every place is still a tenant.** A box serving one family is still a customer with a
customer identity attached to every request. There is a temptation to say "it's one
household, we can drop all that" — do not. Seven separate automated checks in our codebase
exist to catch exactly that shortcut, and the shortcut cannot be undone later without a
rewrite.

**Signing out of one place must not sign out of the others — and the foundation deliberately
does the opposite.** This is the one rule of the three that is not yet met. As described above,
selecting a different place destroys the sign-in of the place being left. Nothing does that
today, because nothing can start a switch — but that is the behaviour waiting behind the first
screen anyone builds on this. Stated here as the target, not as a description, so nobody reads
this section and assumes it is already handled.

---

## 3. Reaching the box when the customer is not in the building

This is the hardest part of the whole design and the part with a real, recurring bill
attached. It deserves the most care.

### The two ways a phone reaches a box far away

**Direct.** The phone and the box find each other and talk to each other over the internet
with nothing of ours in between. Video goes phone-to-box. **This costs us almost nothing.**

**Relayed.** The phone and the box cannot reach each other directly, so every frame of
video goes phone → our server → box, and back. **This costs us real money, continuously,
per camera, per hour anyone is watching.**

### The introducer, and why it is cheap

Even a direct connection needs an introduction. The box does not know where the phone is
and the phone does not know where the box is; something with a fixed address has to hand
each one the other's details. That is the **introducer** — a small service of ours that
does nothing but pass a few hundred bytes each way and then step out of the conversation.

**Cost of the introducer: negligible.** A connection introduction is a few kilobytes. Ten
thousand boxes, each reconnecting once an hour, is a few gigabytes a month. That fits
inside the existing $100–150 monthly ceiling without argument, and the pieces are already
in the codebase — our signalling service does this job today.

**One correction to expectations:** the introducer must stay up for the life of the
product. A customer who bought a box with no subscription still needs our introducer alive
in year four for remote viewing to work. That is a cost, and more importantly a _promise_,
that a one-time sale does not obviously fund. Flagging it here because it is easy to miss
when the pitch is "no subscription."

### The relay, and why it is expensive

Relaying is a bandwidth bill, and bandwidth is billed by the gigabyte.

**CORRECTION — the number you were given earlier was too high, and this is the better one.**
An earlier version of this section said **11 US cents per camera-hour** and **about $13 a
month** for a customer watching four cameras an hour a day. Those figures came from a
guessed video quality — "1080p is about 2 megabits per second" — which is a textbook number,
not ours.

**Our own video is roughly half that size.** The companion findings document works the rate
out from figures this product has actually produced: a real connector observation of
**HD 1080 kbit/s and SD 974 kbit/s** from our own deployment guide, priced at
**$0.12 per gigabyte** taken from a real Google bill line in our own cost log (204.7 GiB for
$24.56, which matches Google's published rate). Working figure: **1 megabit per second per
camera.**

That gives:

- **About 5 US cents per camera-hour** of remote watching (about 6 cents at the configured
  1.2 Mbit/s quality ceiling).
- **About $6 a month** for the customer who leaves four cameras on their phone for an hour a
  day — not $13.
- **About $151 a month** if a hundred customers each watch one hour a day. That number is
  the one worth staring at: on its own it exceeds the entire $100–150 monthly ceiling that
  covers _all_ of our cloud spend today, before a single machine or database is paid for.

**Status of the corrected number: derived from our own measurements, but still not a
measurement of the relay itself.** The video size and the price per gigabyte are both real
readings from this product. What has never been measured is the relay's own behaviour end to
end — and there is a live possibility that the same video is billed **twice**, once on its
way into the relay and once on its way out to the phone, which would push the hundred-
customer month to roughly **$214**. Our own cost review refuses to quote either line
separately until network flow logging is switched on. **So the honest figure for a hundred
customers is a range, $151–$214, not a single number.** Before any of this sets a price, run
the measurement — it is cheap and should happen early.

_(Sources: `docs/superpowers/specs/2026-08-02-video-path-direct-vs-relay-findings.md`
§2.1–2.4 and §2.6.)_

**The situation is worse than it looks, and this is the most important fact in this
section.** Today, 100% of live video already goes through the relay. Direct connection has
never been attempted — not tried and found unreliable, _never attempted_. So we have no
evidence about how often direct actually works for our customers, on their routers, on
Indian home broadband. Industry rule of thumb is that direct succeeds on roughly 70–85% of
home connections, but that is somebody else's number on somebody else's network, and using
it to forecast our bill would be guessing with a decimal point.

### The shape settled on this session — a tiny server that introduces and nudges, and nothing else

This is the architecture agreed with you today. It is written down here because it changes
how big the recurring bill is, and because one part of it — the notification — is the single
most valuable decision in this document.

#### First, a correction to the comparison we have been using

**WhatsApp is not serverless, and it is worth being accurate about it, because the wrong
version of this comparison leads to a design that cannot be built.** WhatsApp runs an
enormous fleet of servers, and every message you send passes through them. What is true, and
what is genuinely remarkable, is two different things:

- **Their servers cannot read what passes through them.** The content is sealed by the
  sender and only the recipient can open it. The server carries a locked box it has no key to.
- **Calls prefer a direct path** between the two phones, and fall back to going through their
  servers when that fails — which, by their own accounts, is roughly **one call in five or
  six**.

Hik-Connect is the same shape: a small always-on service that keeps track of where every box
is, and a media path that goes direct when it can.

**So the achievable goal is not "no server."** It is _a tiny server that only introduces and
nudges, and never carries or reads anything._ That is a real and defensible position, and it
is the one this design takes. It is also honest — and the one-in-five-or-six figure is a
useful reality check against any plan that assumes direct always works.

#### The three kinds of traffic, and why the bill collapses

Not all of the product's traffic is the same size. Separating them is where almost all the
cost saving comes from.

**1. Alerts and notifications — tiny, and effectively free.** A notification is a few hundred
bytes and rides Google's and Apple's own push networks, which we do not pay for. It also
solves a problem that would otherwise be hard: the box does not need to be reachable from
outside to send one, because the box makes the connection _outwards_, and outward connections
pass through home routers, office firewalls and shared-address broadband without anyone
configuring anything.

**2. Analytics, lists and screens — kilobytes.** Camera lists, alert lists, counts, charts.
A few kilobytes each. At any customer count we could ever reach, this is not a bill.

**3. Live video and recording playback — the only expensive traffic there is.** A single
camera watched for an hour is hundreds of megabytes. Everything above is a rounding error
beside it. **This is the only place where a direct connection earns its keep**, and it is the
only place worth spending engineering effort on for cost reasons.

#### The key design: the notification carries no content at all

**The push notification is a bare wake-up nudge. It carries no camera name, no description of
what was detected, no picture, nothing.** The phone receives it, and then connects to the
customer's own box directly and pulls the alert, its thumbnail and — only if the person taps
— its video clip, from the customer's own hardware.

Two consequences, and both are large.

**Our cost is a free ping, at any scale.** Ten customers or ten thousand, the notification
costs us nothing, because we are only asking Google or Apple to wake a phone. The actual
alert never touches us.

**We never see a customer's frame or event, so the privacy claim is real rather than
marketing.** We cannot show a customer's footage to anyone, because we do not have it and it
never passes through us. That is a straight answer to the question every camera customer asks,
and it is one very few competitors can give honestly.

**It also feels faster, not slower.** A thumbnail is around 50 kilobytes. A clip is hundreds
of megabytes. The phone fetches the small thing immediately, so the alert appears with its
picture almost instantly, and the large thing only moves when someone actually taps to watch.

**One thing this costs the customer, stated honestly:** if the phone cannot reach the box at
that moment, the notification arrives saying only that something happened, and the detail
fills in when the connection comes back. That is a worse notification than one carrying the
detail inside it. It is the price of never holding customer content, and it is a trade worth
making — but it should be a deliberate choice, not a surprise. **Note also that notification
taps do nothing at all in the app today** (see 7.6), so this is new work rather than a change
to something working.

#### What the introducer actually costs — put in one line

Described above: the box says "here I am," the phone asks "where is my box." **Kilobytes per
connection — not per minute, per connection.** One modest machine serves thousands of boxes,
and the whole fleet's introducer bill is **tens of dollars a month in total, not per
customer.** The commitment it carries — that it must stay alive for the life of the product —
is the point already made above and is worth deciding consciously rather than inheriting.

#### What this does not settle

**Everything above is about the cheap traffic, and it works.** The expensive traffic — live
video and recording playback — still has to get from the box to the phone somehow, and for
the customers where a direct connection fails, we still have to decide what happens. That is
the next part of this section, and it is deliberately still open.

### The three fallback policies — OPEN DECISION, product owner

Everything above is background for this one choice: **when direct fails, what happens?**

I am not choosing. Here are three, with what each costs us and what each does to the
customer.

---

**Policy A — Never relay. Direct only.**

_What the customer sees:_ Remote viewing works on most home networks. On the ones where it
does not, the app says plainly "This place can't be reached from outside its network" and
offers instructions for the customer's router. In the building, on their own wifi,
everything always works.

_What it costs us:_ Effectively nothing. Introducer only.

_The consequence:_ Somewhere between one in seven and one in three customers finds that the
headline feature — check your shop from anywhere — does not work for them, through no fault
they can see. Those customers call support, and support has no fix to offer beyond "change
a setting on your router," which most home customers will not do. Some will return the box.
Reviews will say "doesn't work remotely."

_Variant worth knowing about:_ we can offer the customer the option to open a port on their
own router, which makes direct work almost always. It is free for us. It requires the
customer to do something technical, and it is a security decision made by someone who does
not know they are making one. UniFi effectively takes this path with a cloud assist.

---

**Policy B — Always relay when direct fails. We pay.**

_What the customer sees:_ It just works, everywhere, always. Identical to the cloud
product. No explanations, no router settings, no support calls about reachability.

_What it costs us:_ Unbounded and unpredictable, in a way that scales with how much
customers _like_ the product. A customer who watches more costs us more, forever, having
paid us once. There is no ceiling on this that is not an arbitrary cut-off, and it lands on
a cloud budget currently capped at $100–150 a month.

_The consequence:_ This is the best product and it is the business risk. Selling a thousand
boxes creates a recurring bill funded by nothing. It can be survivable if relay use turns
out to be rare and short — which is exactly the thing we have never measured.

---

**Policy C — Relay is a paid add-on.**

_What the customer sees:_ The box is bought once. Remote viewing works directly where it
can. Where it cannot, the app offers "Remote access — ₹X a month" and explains in one
sentence why. If they decline, they get Policy A's experience.

_What it costs us:_ Bounded by what customers pay for. Costs and revenue move together.

_The consequence:_ The pitch is "no subscription" and this puts a subscription back on the
table — for the customers who happen to have the wrong router, who did nothing wrong and
will not understand why their neighbour pays nothing. It also means building billing,
which today does not exist anywhere in this product. This is the most defensible economics
and the least comfortable conversation.

---

**Two things about all three policies that make the decision easier than it looks:**

**This is a runtime setting, not a rebuild.** The choice can be changed later without
customers reinstalling anything, without a new app in the store, without new hardware. That
part holds: whichever policy you pick, it is a setting we change, and the same underlying
work serves all three.

**CORRECTION — the switch that looks like the head start is a trap, not a head start.** An
earlier version of this section said "the mechanism partly exists already: our signalling
service has a switch that stops handing out relay servers entirely," and implied the
remaining work was small. That is wrong in a way worth being precise about, because someone
could turn that switch on believing it enables direct video.

There is a setting called `WEBRTC_P2P_ONLY`. It reads exactly like the switch for this job.
What it actually does is **stop telling the phone about the relay**. It does nothing at all
to the video server, which goes on offering the relay as the only address it has. The result
is a phone with no route to anything.

Put in customer terms: **turning that switch on today ends live video on the phone. It does
not turn on direct video.** It is currently off in production and must stay off. Our own
findings document states it in one line: _"Flipping the flag ends mobile live video. It does
not enable direct video."_

**What the work actually is,** since the switch does not do it: the video server has to be
given an address of its own to offer — which on a box is straightforward, because a working
example of exactly that configuration already exists in this repository from the old
single-machine profile — and the service has to be allowed to start without relay settings
at all, which today it refuses to do. Neither is enormous. Neither is a flag flip. And on
the cloud side, giving the video server a public address of its own reopens a security
decision that was deliberately made and locked with a build gate, so it is a separate,
larger question that should not be started yet.

_(Source: `docs/superpowers/specs/2026-08-02-video-path-direct-vs-relay-findings.md` §1.5,
§4.2, §4.3 and §4.5.)_

**Therefore: build the mechanism, defer the policy, and measure first.** You do not have to
decide today, and deciding today means deciding on a guess. What you _should_ decide is
that we measure — how often direct succeeds on real customer connections, and what an hour
of relayed Veyviz video actually costs — before the policy is set. That measurement is a
few weeks of a small trial, not a project.

---

## 4. Home tier and mid-business tier

Same app. Same server conversation. Same box software. The difference is what is switched
on, and how big a machine it runs on.

### What the home tier does without

- **One place only.** One box, one home. No switching between sites, because there is one.
- **No number-plate reading.** It is expensive to run, needs a stronger machine, and a
  household does not need it.
- **No PDF reports.** Worth naming the cost: the reporting service ships a full browser
  engine to draw PDFs and is by far our largest piece of software — over 360 MB, roughly
  seven times a normal service. Leaving it out of the home box is the single biggest saving
  available and costs a home user nothing they would miss.
- **No evidence-handling or legal-hold workflow.** That exists for organisations that face
  audits.
- **Short retention.** A week or two of recording, limited by the box's disk.
- **A couple of users, no role structure.** The household, not an org chart.

### What the mid-business tier adds

- **More cameras**, and a machine sized for them.
- **Number-plate reading**, for a gate or a yard.
- **Reports**, because someone has to show a manager something.
- **Real users and roles** — a manager sees everything, a guard sees the gate.
- **Longer retention**, meaning a bigger disk, which is mostly a hardware line item.
- **Possibly more than one box**, one per site, which the app's list of places already
  handles because that is exactly what section 2 built.

### How a feature being absent should behave

Already decided, already built, do not redesign it. When the server says a feature is not
available, **the app hides that control completely.** No greyed-out buttons, no "upgrade to
unlock" toasts, no dead menu items. A home customer's app simply does not contain a reports
screen, and the app looks like it was built for them. The mechanism — the server telling the
app what it can do — exists and is in use today.

**OPEN DECISION — product owner: is the tier a hardware choice or a software licence?**
Two ways to sell this. Either the tiers are different hardware (a smaller and a larger box,
each with what fits) or the tiers are the same box with features unlocked by what the
customer paid. The first is simpler to build and harder to upsell — a customer who wants
number plates has to buy a new box. The second is the opposite. This choice determines
whether section 5's licensing needs to control features at all, so it should be answered
before section 5.

---

## 5. Licensing and activation for a one-time sale

The customer paid once. What, if anything, stops them from copying the software onto ten
more machines, or giving it to a friend?

Four options. Not choosing.

**Option 1 — Nothing. No licence, no activation.**
The customer bought hardware; the software comes with it.
_For:_ Nothing to build, nothing to keep alive, nothing to go wrong, nothing to support.
Fastest to market by a wide margin.
_Against:_ No control over copying. No idea how many installations exist. No way to reach
customers with a security update because we do not know they exist. No path to sell an
upgrade later.

**Option 2 — A licence file, issued by us, entered once, no internet needed.**
_For:_ Works in a building with no internet at all, which some customers genuinely have. We
control what the customer gets.
_Against:_ A file can be copied unless it is tied to the specific machine, and tying it to
the machine means a customer who replaces a failed disk finds their system refuses to run —
a support call, from an angry customer, about hardware that broke through no fault of
theirs. That failure mode is worse than the piracy it prevents.

**Option 3 — Activate online once, then never again.**
_For:_ We learn how many boxes are out there and can contact customers about security
updates. Copying is meaningfully harder. Customer only needs internet on setup day.
_Against:_ Our activation service becomes something we must keep running for as long as any
customer might set up a box — which for hardware sold outright is a decade. If that service
is ever down, nobody can set up a new box that day.

**Option 4 — Check in periodically, say every 90 days.**
_For:_ The strongest control. Enables subscriptions and revocation.
_Against:_ It contradicts the product. "Buy it once, it is yours" is not true if it stops
working when we stop answering. It also builds a kill switch into a customer's security
system, and one day someone will trip it by accident.

**The one constraint that is not open, and I want to be blunt about it.**
Whatever is chosen, **a licence check must never be able to stop live video or recording.**
If our licence server has a bad day and a customer's shop cameras stop recording, we have
turned a business problem of ours into a security failure of theirs. If a licence lapses,
the right behaviour is to withhold new _features_ — not to stop watching the door. This
should be written into whichever option you pick.

**OPEN DECISION — product owner: which of the four, and does the licence control features?**
Depends on the section 4 decision. If tiers are hardware, licensing only needs to answer
"is this a genuine box," and Option 1 or 3 suffices. If tiers are software unlocks, the
licence has to carry what was bought, which rules out Option 1.

---

## 6. "veyviz-lite" — three different products wearing one name

The phrase has been used but never defined, and it currently means three incompatible
things. Naming them is the point of this section. **Not choosing, not building.**

### Meaning (a): a cut-down app

The same box, the same software, but the app shows fewer screens to home users.

_What it costs to build:_ Close to nothing. The mechanism already exists — the server tells
the app which features are available and the app hides the rest, which is exactly what
section 4 describes. There is no new architecture here at all.

_The question you must answer:_ Is "lite" a thing the customer sees and buys by name, or is
it just what a home box happens to look like? If it is a named product, it needs a price,
packaging and a comparison table. If it is not, it needs nothing and should not be given a
name at all.

### Meaning (b): a cut-down server package

A smaller build of the box software with fewer parts, so it fits and runs on a cheap
machine.

_What it costs to build:_ Real work, and the largest technical item in this document. Our
current full stack is 44 separate pieces running together — far more than a home PC should
carry. Some are obvious removals (the 360 MB reporting service, the anti-virus scanner, the
log-shipping stack). Others are entangled, and the work is not deleting them but answering
what happens when they are absent: does the gateway return an error, or does it correctly
report that the capability is off? Today, nobody knows, because no piece of this system has
ever run without the others.

_The question you must answer:_ **Is a box allowed to omit parts entirely, or must every
part be present and simply idle?** This is a fork in the road. "Omit" gives a genuinely
small box and creates a second configuration to test forever. "Present but idle" is much
less work and much less risky, but the box needs more memory and a bigger machine, which
shows up directly in the hardware price you can hit. This is a cost-versus-price decision
and it is yours.

### Meaning (c): a separate free single-camera product

A different, free thing — one camera, basic viewing — as a way in.

_What it costs to build:_ The most, by a distance. It is a second product: its own store
listing, its own support, its own updates, its own reviews, its own security
responsibility. And it contradicts section 1's argument for one app, so if this is the
direction, section 1 needs revisiting rather than ignoring.

_The question you must answer:_ Is the goal to get people onto the paid box, or to have a
free product in the market? If it is the first, a free trial of the real thing does that
job with no second product. If it is genuinely the second, that is a strategy decision far
above this document.

**All three are OPEN. Product owner decides which — if any — "veyviz-lite" means, before
anyone writes a line of code under that name.** Right now the name is doing damage, because
three people can agree to build "veyviz-lite" and build three different things.

---

## 7. Where this collides with decisions already taken

These are not risks I am predicting. They are conflicts with things already written down
and already true in the code, which I checked in the tree today. Authentication first,
because it is the largest.

### 7.1 Sign-in — the box has no identity server and no secret vault

**What is decided today.** Signing in is done by our gateway, which is the only thing
allowed to handle a password. It checks the password against Keycloak — an enterprise
identity server — using a secret that lives in Google's Secret Manager and is delivered to
the gateway as a file. You approved this (AUTH-001) and it is the right design for cloud.

**What breaks on a box.** There is no Google Secret Manager in a customer's cupboard. And
Keycloak is not a small thing: it is the second-largest piece of software we ship, about
250 MB, and it needs its own database beside it. Put plainly: **as things stand today, for
a home customer to type a password into the Veyviz app, their mini-PC has to run a full
enterprise identity server and a second database, just for one family's login.**

**Three ways out. OPEN DECISION, product owner — and this one blocks the most other work.**

1. **Run Keycloak on the box anyway.** No new decision needed, the design is unchanged and
   proven. Costs memory, disk and startup time on the machine where those are scarcest, and
   makes the cheap box less cheap.
2. **A small local account store, for boxes only.** The gateway keeps its role as the only
   thing that handles passwords, but on a box it checks against something small instead of
   Keycloak. Right-sized, much lighter. **This requires a new written decision that amends
   AUTH-001 for the on-prem shape** — it is not an implementation detail somebody can decide
   in a code review.
3. **Sign in through our cloud, even for a box.** Lightest box, and it puts a permanent
   dependence on our servers inside the product we are selling as subscription-free. A
   customer whose internet is down could not sign in to the box sitting three feet away.

The secret does not reach the phone under any of these — that guarantee holds.

### 7.2 The secret would now sit in a customer's building

Whichever option above is chosen, if the box holds a secret, that secret is in a cupboard we
do not control. AUTH-001 promised the secret never reaches the _phone_; it quietly assumed
the secret sits in our data centre. A box changes that assumption.

**Not open — this is a requirement, and I want it stated so it cannot be lost:** every box
gets its own secret, generated for that box. Never one shared secret in every box. If one
shared secret ships in the image, one curious customer opening one box compromises every
customer who ever bought one.

### 7.3 We lose the emergency off switch

Today, if something goes badly wrong with mobile sign-in, we change one setting and mobile
sign-in stops for everybody, everywhere, in one action. That works because the servers are
ours.

**On a box, we cannot do that.** The setting still exists on the box, but we have no way to
reach in and change it. The same applies to every other central control we have over the
mobile experience.

**OPEN DECISION — product owner: accept the loss, or build a replacement?** Accepting it
means that if a serious flaw is found, our only remedy is asking customers to install an
update and hoping they do. Building a replacement means the box phoning home regularly,
which is Option 4 in section 5 wearing a different hat, with the same objection: it puts a
switch in our hands over equipment the customer owns outright. Both answers are
defensible. Neither is free. This should be decided consciously rather than discovered.

### 7.4 The app physically cannot talk to a box today

**Blocking, and it blocks everything else.** The app refuses to talk to any server that is
not using a secure connection. A box on a home network at an ordinary local address is
unreachable. Not "insecure" — _unreachable_. The app will not attempt it.

**CORRECTION — an earlier version of this section said this was enforced in three places.
The real count is ten, and the difference matters for how big item 1 in section 8 is.**
Counted in the tree: **nine separate places in the app's own code**, each one an independent
refusal on a different feature — the main server conversation, alert evidence, recording
media, recording export downloads, recording playback, live video, the saved-server address
list, the unused browser sign-in path, and one leftover preview path. On top of those,
**Android itself is told to forbid insecure traffic** at the level below where any of our
code runs.

That is not one guard to think about. It is ten independent refusals, written by different
people at different times, spread across nine files. **This is why item 1 in section 8 is
the first thing to do and is not a small change** — a box needs a certificate the phone
already trusts, because there is no realistic version of this where we go and weaken ten
separate guards one by one, and we should not want to.

_(Verified 2026-08-02. The count of nine is right; an earlier version of this line sent you to
the wrong place for one of them. **Eight** are in `apps/mobile/src/services/` —
`mobileApiClient.ts:189`, `mobileAlertEvidenceRuntime.ts:368`,
`mobileRecordingMediaRuntime.ts:372`, `mobileRecordingExportDownloadRuntime.ts:276`,
`mobileRecordingPlaybackRuntime.ts:79`, `mobileWhepSessionRuntime.ts:681`,
`mobileServerEndpoints.ts:307`, `mobilePkceAuthRuntime.ts:425`. The **ninth is not in that
folder**: it is `apps/mobile/src/native/hooks/useNativeSdPreview.ts:177`. The tenth refusal is
`apps/mobile/plugins/withAndroidSecurity.js:94`, which sets Android's own
`usesCleartextTraffic` to `false`.)_

That is correct behaviour and should not be weakened. But it means **every box needs a
security certificate that the phone already trusts**, and there are only a few ways to get
one:

- Give each box a real internet name and fetch a proper certificate — needs us to run a name
  service for the life of the product, which is another permanent cloud dependency inside
  the subscription-free product.
- Issue each box a certificate ourselves. We already have the machinery for this; it signs
  certificates for camera equipment today. Needs the app taught to trust boxes specifically,
  which is a narrow, reviewable change.
- Relax the rule for a box the customer scanned and explicitly trusted. Smallest change,
  weakest guarantee, and it must never widen beyond a scanned-and-paired box.

**OPEN DECISION — product owner, on advice: which certificate approach?** This is the first
thing that must be settled, because until it is, no box can be tested with the real app at
all — not even on a desk.

### 7.5 The box is production, and our rules say production is only ever cloud

Written down and currently true: production changes happen only through our cloud pipeline,
and the Docker Compose setup is explicitly "not production authority." **A box in a
customer's shop is production, and it is neither of those things.**

**OPEN DECISION — product owner: name a third deployment class for boxes, with its own
rules.** The trap to avoid is quietly reusing the existing Compose file as the box's
software, because that file is on record as not being production-grade — using it anyway
would contradict a written decision without anyone noticing they did it.

### 7.6 Smaller collisions, each real, each already verified

- **Server address selection must be added, never substituted.** The app-to-server contract
  is required to only ever gain fields, never change the meaning of existing ones. Choosing
  which server to talk to must be a new, optional thing.
- **The phone must not be handed the box's video-server address, even on a LAN.** It is
  forbidden by contract and by your own gateway-only boundary. The shortcut is tempting
  precisely because it would work; it must not be taken.
- **Notification taps are wired to our cloud address, baked into the app at build time.**
  They cannot point at a customer's box without a rebuild. On-prem notifications need the
  app's own link scheme instead, which is already declared. Note that notification taps do
  nothing at all today, so this is new work, not a repair.
- **Device registration currently fails if there is no push notification token,** and the
  fail-closed version of it signs the user out when that happens. A box with no internet can
  never obtain a push token. These two things — registering a device, and registering for
  notifications — must be separated before on-prem, or a customer on a box gets signed out
  on every sign-in. The app is safe today because it happens to call the non-revoking
  version, but the trap is sitting there.
- **CORRECTED TWICE — the phone app _does_ have an automatic check, but it proves less than
  the first correction claimed.** The original version said flatly "the phone app has no
  automated build check at all." That is false. The correction to it then said the check
  "assembles the app for Android exactly the way a phone would load it." That overstates it,
  and the overstatement matters, because it makes it sound as though we have proof the app
  builds. We do not.
  **What the check really does.** Every time work is pushed on this line of development, a
  check runs by itself and does five things: it type-checks the app, runs the app's two test
  suites, runs the two design gates (no stray colours, and every status colour readable), and —
  the important one — **packs the app's own code for Android the way a phone would load it, and
  compiles that pack.** If someone adds a screen that imports something missing, that step
  fails automatically before it ever reaches a handset. That is precisely the fault that once
  stranded a device build, and it is now caught.
  **What it is not.** It is not building the app. The workflow says so in its own comment, in
  one line: _"It is not a native build: no Gradle, no NDK, no signing."_ Nothing installable
  comes out of it. Our own decisions log records the real Android build as checking we
  knowingly gave up when the old shell was retired (`context/DECISIONS.md`, MOBILE-003:
  _"the retired workflow ran a real Android assemble as compile proof; `apps/mobile` has no
  equivalent candidate builder"_). The pack-and-compile step added since then covers part of
  that loss — a broken import is caught — and none of the rest. A fault that only appears when
  the app is genuinely built for a phone is still found by a person, on a handset, or not at
  all. Adding on-prem gives the check that exists a second thing to prove — that the app's code
  still packs when it is built to talk to a box — which is a small addition to something that
  already exists, not a new thing to build.
  _(Verified 2026-08-02 in `.github/workflows/mobile.yml`: triggers on push to `codex/**` for
  `apps/mobile/**`, lines 22-43; gates at 67-77; the pack-and-compile step at 85-89, which runs
  `npx expo export --platform android`; the "not a native build" note is line 84.)_

---

## 8. What to build, in order

Each item says what it unblocks. **Two of the seven have anything behind them, and neither is
usable.** Item 2's foundation exists and is tested, but nothing on screen reaches it. Item 4
has a written package on disk (`deploy/onprem/`) that has never been run on any machine. The
other five have not been started. See the status section at the top.

**1. Certificates for boxes.** _(Section 7.4 — needs your decision first.)_
Unblocks: literally everything else. Until this is settled, the real app cannot connect to a
real box even on a desk, so nothing downstream can be tested. **Smallest first step: put one
box on a desk with one certificate approach and prove the unmodified app connects.**

**2. The app learns to hold more than one place, and to pair by scanning.** _(Section 2.)_
Unblocks: any on-prem testing at all, and it is the item that proves the "one app" claim in
section 1 is real. Also useful on its own — a cloud customer with two tenants benefits.
_Part-done, underneath only:_ the layer that holds several servers and moves between them
safely is built and tested. **The screens are not.** There is no "Add a place" control, no
list, no switcher, and no scanning. Until those exist, this item is not usable and should not
be counted as delivered.

**3. Sign-in on a box.** _(Section 7.1 — needs your decision first.)_
Unblocks: a real person using a real box, rather than a demo. Until this lands, a box is a
prototype.

**4. The box software package.** _(Sections 6b and 7.5 — needs two of your decisions.)_
Unblocks: knowing what a box costs to make, which unblocks the price, which unblocks
everything commercial. Cannot be finished before the "omit parts or keep them idle" question in
section 6 is answered.
_Part-done, on paper only:_ a first package and an installer's guide exist under
`deploy/onprem/`. **They have never been run on any machine, by anyone.** They are written from
the software as it stands rather than from an installation someone watched succeed, so treat
them as a draft to test, not as a working product. Nothing about the box price can be trusted
until this has actually been installed once.

**5. Remote reach: introducer, content-free notifications, then measurement, then policy.**
_(Section 3.)_
Unblocks: the pricing and the support promise. Two parts, and the first is much cheaper than
the second.

_The cheap part, and it should go first:_ the introducer, and the **content-free wake-up
notification** with the phone pulling the alert and its thumbnail from the customer's own box.
This is where the cost collapses and where the privacy claim becomes true, and it does not
depend on any of the open decisions below. Note that notification taps do nothing in the app
today (7.6), so this is new work.

_The expensive part, and it must wait for numbers:_ live video and playback. **Do the
measurement before the policy.** Two numbers are needed and neither exists: how often a direct
connection actually succeeds on our customers' networks, and what one hour of relayed Veyviz
video really costs us end to end. **Policies A, B and C stay open until then** — the point of
building the mechanism first is that the choice can be made later, with evidence, and changed
afterwards without customers reinstalling anything.

**6. Licensing and activation.** _(Section 5 — needs your decision.)_
Unblocks: selling one. Deliberately late, because the section 4 tier decision changes what
licensing has to do.

**7. Whatever "veyviz-lite" turns out to mean.** _(Section 6.)_
Unblocks: nothing else. Deliberately last, and it cannot sensibly start until item 4 has
revealed what a box actually contains.

---

## Open questions, collected

Every one of these is a decision for the **product owner**. None can be settled by
engineering alone. Ordered by what blocks the most.

| #   | Question                                                                                | Blocks            | Section |
| --- | --------------------------------------------------------------------------------------- | ----------------- | ------- |
| 1   | How does a box get a security certificate the phone trusts?                             | Everything        | 7.4     |
| 2   | How does someone sign in to a box — full Keycloak, small local store, or via our cloud? | Items 3, 4        | 7.1     |
| 3   | May the box omit software parts entirely, or must they all be present and idle?         | Item 4, box price | 6b      |
| 4   | What is the third deployment class for boxes called, and what are its rules?            | Item 4            | 7.5     |
| 5   | Relay policy A, B or C when direct fails? _(Defer until measured — see item 5.)_        | Pricing           | 3       |
| 6   | Are tiers different hardware, or the same box with software unlocks?                    | Question 7        | 4       |
| 7   | Which licensing option, and does it carry what was bought?                              | Item 6            | 5       |
| 8   | Do we accept losing the central emergency off switch, or build a replacement?           | —                 | 7.3     |
| 9   | What does "veyviz-lite" mean — cut-down app, cut-down server, or separate product?      | Item 7            | 6       |
| 10  | Pairing code on a printed sticker, or shown on a screen?                                | Hardware order    | 2       |

## What is genuinely unknown

Stated plainly so nobody later mistakes an estimate for a fact.

- **How often a direct connection will work for our customers.** Never attempted. All live
  video today goes through the relay. The 70–85% figure in section 3 is an industry rule of
  thumb, not our measurement.
- **What relaying actually costs per camera-hour.** The corrected figure — about 5 cents,
  replacing the 11 cents an earlier version of this document quoted — is built from our own
  measured video size and our own bill line, but the relay itself has still never been
  measured end to end. There is an open question of whether the same video is charged twice,
  which is why the hundred-customer month is a range of $151–$214 rather than a number.
- **Whether direct connection works at all in our system.** It has never run. The setting
  that looks like the switch for it (`WEBRTC_P2P_ONLY`) does not do that job — turning it on
  would end live video on the phone rather than enable a direct path. See section 3.
- **What a box costs to build,** because we do not yet know how much software has to be on
  it — that is question 3.
- **How small the box software can get.** 44 pieces today. Some obviously go. Nobody has
  ever run this system with pieces missing, so the honest answer to "what breaks" is that we
  do not know yet.
- **Whether the phone app builds as a real, installable Android app in an automated way. It
  does not, and this is still genuinely unknown.** The first version of this document claimed
  there was no check at all, which was too wide; the correction claimed the check "assembles
  the app," which was too narrow a reading of what it does. The truth in between: the automatic
  check packs the app's code the way a phone loads it and compiles that pack, so a missing or
  broken piece of code is caught (see 7.6). The app itself is never built. The workflow says so
  in its own comment — _"not a native build: no Gradle, no NDK, no signing"_ — and our decisions
  log records the real Android build as checking we gave up. A fault that only shows up there
  is still found by a person, on a handset, or not at all.
