# Installing a Veyviz box

This guide is for the person putting the box in. You do not need to be a programmer.
You do need to be comfortable typing commands exactly as written and reading what comes back.

Read the two warnings first. They save wasted trips.

---

## Before you start: two things are not finished yet

**1. The phone app cannot connect to a box yet.** The app refuses any connection that is not
properly secured, and nobody has yet decided how a box gets the kind of security certificate
the app will accept. (A *certificate* is the file that lets the phone prove it is talking to
the right machine and not an impostor.) Until that is decided, the web page on the box works
and the phone app does not. Do not promise a customer a working phone until you are told this
is settled.

**2. This procedure has never been run on real hardware.** It is written from the software as
it stands, not from an installation anyone watched succeed. Expect to hit at least one thing
this page does not cover. Write down what happened and send it back.

---

## 1. What to buy

| Part | What to get | Why |
| --- | --- | --- |
| The box | A mini-PC with an Intel or AMD chip (for example an Intel N100 mini-PC) | The software is only built for Intel/AMD chips. A Raspberry Pi or any other ARM device **will not run it** — no version has ever been built for those. |
| Memory (RAM) | **8 GB minimum. 16 GB if more than about 8 cameras.** | Below 8 GB the box will be constantly out of memory and cameras will drop. See `SIZING.md`. |
| System disk | 250 GB SSD | Holds the operating system and the software itself. |
| Video disk | **A second, larger disk — 2 TB for a small shop.** | This is where recordings go. Size it from the table in `SIZING.md`; recordings are the only thing that grows. |
| Network | A wired network cable | Wi-Fi is not good enough for several camera streams at once. |
| Power protection | A small UPS (battery backup) — optional but recommended | Pulling the plug on a machine that is writing video can corrupt the recording database. |

Do not buy a box with less than 8 GB of memory to save money. It is the one part you cannot
work around later.

## 2. Where to plug it in

1. Put the box near the router or network switch. It can go in a cupboard. It needs air.
2. Plug the **network cable** from the box into the router or switch. Not Wi-Fi.
3. Make sure the **cameras are on the same network** — same router, or a switch plugged into it.
4. Plug in **power**. Use the UPS if you have one.
5. For setup only, plug in a **monitor and keyboard**. You can unplug them when you are done.

## 3. Install the operating system

Install **Ubuntu Server 24.04 LTS** from a USB stick. Accept the defaults, with three
exceptions:

- Give the machine a name you will recognise, for example `veyviz-box`.
- When it asks, choose **"Install OpenSSH server"**. (*SSH* is how you connect to the box from
  another computer later, so you do not have to carry a monitor to site.)
- Do **not** let it use the whole big video disk for the system. The system goes on the SSD.

When it has finished and rebooted, log in at the black screen and type:

```bash
ip addr show
```

Write down the address that starts with `192.168.` or `10.`. That is the box's address on the
network. You will need it. Ask whoever manages the router to **reserve that address for this
box** so it never changes.

## 4. Install Docker

*Docker* is the tool that runs the Veyviz software as a set of self-contained parts, so it
does not matter what else is on the machine.

Type these three lines, one at a time, waiting for each to finish:

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
sudo reboot
```

The box restarts. Log back in and check it worked:

```bash
docker version
```

You should see two blocks of text, one headed `Client` and one headed `Server`. If you only
see `Client`, or an error about permission, wait a minute and try again — if it still fails,
see the trouble table at the bottom.

## 5. Put the Veyviz software on the box

Copy the `veyviz` folder you were given onto the box, into `/opt/veyviz`. From your own
laptop, on the same network:

```bash
scp -r ./veyviz YOUR-LOGIN@192.168.1.50:/tmp/veyviz
```

Replace `YOUR-LOGIN` with the username you made during setup, and `192.168.1.50` with the
address you wrote down. Then, on the box:

```bash
sudo mv /tmp/veyviz /opt/veyviz
cd /opt/veyviz
ls
```

The `ls` should list a file whose name ends in `.yml` — that is the file describing all the
parts of the system. Everything below assumes it is called `docker-compose.onprem.yml`. **If
`ls` shows a different `.yml` name, use that name instead** everywhere it appears below. There
is only one.

## 6. Fill in the settings

```bash
cd /opt/veyviz
cp .env.onprem.example .env.onprem
nano .env.onprem
```

(`nano` is a simple text editor. Arrow keys to move, type to change, `Ctrl+O` then `Enter` to
save, `Ctrl+X` to quit.)

You only need to set these. Leave everything else exactly as it is.

| Setting | What to put |
| --- | --- |
| `APP_HOST` | The name people will type to reach the box. Ask before you install — this depends on the unfinished certificate decision above. |
| `ACME_EMAIL` | An email address to receive certificate expiry warnings. |
| Any line ending `change-me` | Replace with a long random password. Different one for each line. Write them in the customer's password record. |

Do not leave any `change-me` password in place. They are placeholders, they are public, and
they are the passwords to the customer's recordings.

## 7. Start it

```bash
cd /opt/veyviz
docker compose -f docker-compose.onprem.yml up -d
```

The first run downloads and builds everything. **Expect 15–45 minutes on a normal connection**
and no useful output for long stretches. That is normal. Do not interrupt it.

## 8. How to tell it worked

Run all four checks. If any one fails, stop and go to the trouble table.

**Check 1 — the parts are running.**

```bash
cd /opt/veyviz
docker compose -f docker-compose.onprem.yml ps
```

Every line should say `running` or `healthy`, except the ones whose names end in `-init`,
`-migrate` or `-bootstrap`. Those are one-off setup jobs and should say `exited (0)` — the
`(0)` means they finished successfully. Anything saying `restarting` is broken.

**Check 2 — the web page answers.**

On a computer on the same network, open a browser and go to the address in `APP_HOST`. You
should get a Veyviz sign-in page. If the browser warns about the certificate, that is the
unfinished item at the top of this page, not a mistake you made.

**Check 3 — you can sign in and add a camera.**

Sign in, add one camera, and confirm you see live picture from it in the web page. Until this
works, nothing else will.

**Check 4 — it survives a restart.** This is the check people skip and regret.

```bash
sudo reboot
```

Wait three minutes, log back in, and run Check 1 again. Everything should have come back by
itself. If it did not, the box will not survive a power cut at the customer's site.

## 9. Updating later

**There is no update mechanism yet. Nothing in the software checks for or installs updates.**
Until one is built, an update is a site visit:

```bash
cd /opt/veyviz
docker compose -f docker-compose.onprem.yml down
# copy the new veyviz folder over /opt/veyviz, keeping the .env.onprem file you filled in
docker compose -f docker-compose.onprem.yml up -d
```

Two rules:

- **Keep the `.env.onprem` file.** Copy it somewhere safe first and put it back. If you overwrite it
  the passwords change and the box cannot read its own recordings.
- Recordings and settings live on disk separately and survive this. The stored video is not
  deleted by an update.

## 10. When it does not come up

Work down this table. The first command in each row tells you which case you are in.

| What you see | Type this | What it means and what to do |
| --- | --- | --- |
| `docker: command not found` | `curl -fsSL https://get.docker.com \| sudo sh` | Docker did not install. Run step 4 again. |
| `permission denied ... docker.sock` | `sudo reboot` | Your login was added to the Docker group but the box has not picked it up. A restart fixes it. |
| A part says `restarting` over and over | `docker compose -f docker-compose.onprem.yml logs --tail=50 NAME` (put the part's name in place of `NAME`) | Read the last lines. Almost always a wrong or missing value in `.env.onprem`. |
| Nothing starts, message mentions memory | `free -h` | The box does not have enough memory. If the total is under 8 GB, no amount of fiddling fixes it — fit more memory. |
| Web page does not load at all | `docker compose -f docker-compose.onprem.yml ps caddy` | The front door is down. If it is running, the problem is the address or the network, not the box. |
| Web page loads but says it cannot reach the server | `docker compose -f docker-compose.onprem.yml logs --tail=50 api-gateway-core` | The front door is up but the system behind it is not. |
| Camera added but no picture | `docker compose -f docker-compose.onprem.yml logs --tail=50 mediamtx` | Usually the camera's address, username or password is wrong, or the camera is on a different network from the box. |
| It worked, then stopped days later | `df -h` | Almost certainly a full disk. Look at the line for the video disk. If it is at 100%, reduce how many days of video are kept. |
| Everything looks right, still nothing | `docker compose -f docker-compose.onprem.yml logs --tail=200 > /tmp/veyviz.log` | Send `/tmp/veyviz.log` back with a description of what you did. Do not keep restarting it. |

**Two things never to do:**

- Never delete the video disk's contents to "start clean". That is the customer's evidence.
- Never run `docker system prune -a`. It deletes the software and you will reinstall from
  step 5.

---

## Words used on this page

- **Container** — one self-contained part of the system, running on its own.
- **Docker** — the tool that runs those parts.
- **Docker Compose** — the tool that starts all the parts together, using the `.yml` file.
- **`.env.onprem` file** — the settings file. Passwords and addresses live here.
- **Certificate** — the file that proves the box is really the box, so phones and browsers
  will trust it.
- **SSH** — connecting to the box from another computer, with no monitor attached.
- **UPS** — a battery that keeps the box running through a short power cut.
