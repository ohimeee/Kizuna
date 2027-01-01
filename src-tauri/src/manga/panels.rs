//! Dark "Panel background" for the manga readers: the white space around and between the panels turns
//! as dark as the reader, while the art and the speech bubbles keep their own white.
//!
//! What counts as a gap is white that reaches the left or right edge of the page and is shaped like a
//! gutter: it runs across the page, or along straight panel sides. A bubble or a white shirt is cut off
//! from it by its outline, and one that the page's edge cuts through is round, so both are left alone.
//! Lettering that sits straight on the gap would vanish, so that turns light.

use image::RgbImage;

/// The reader's own dark, so the gaps blend into it: `.reader` in the manga reader page, or the black
/// of Android's native reader.
const DARK: f32 = if cfg!(target_os = "android") { 0.0 } else { 17.0 };
/// Turned lettering: soft white, easier on the eyes than 255.
const INK: f32 = 230.0;
/// How much darker than the paper a pixel (its darkest channel) may be and still be page white.
const SLACK: u8 = 19;
/// How far from a gap lines and letters still have the page's white mixed into them: blur and JPEG noise.
const RIM: u8 = 4;

// What `lettering` finds for each pixel; 0 is anything but lettering.
/// Pale noise at the edge of something.
const LOOSE: u8 = 1;
/// Not to be touched. (Not a letter that keeps its colour: those have an ink of at least 1.)
const LEFT: u8 = 2;
/// From here on: a letter that keeps its colour, plus a quarter of the darkest channel of its ink.
const KEPT: u8 = 3;
/// From here on: a letter that changes from dark to light, and how much to strengthen it (100 is as it was).
const TURNED: u8 = 100;

/// A stretch of pixels in one row.
#[derive(Clone, Copy)]
struct Run {
    y: u32,
    x0: u32,
    /// Last pixel, included.
    x1: u32,
}

/// Runs of `on` pixels joined into connected areas, a row at a time (a webtoon page can be 15,000 px
/// tall, so no list of single pixels).
struct Groups {
    runs: Vec<Run>,
    parent: Vec<u32>,
}

impl Groups {
    fn new(on: impl Fn(usize) -> bool, w: usize, h: usize, diagonal: bool) -> Self {
        let mut g = Groups { runs: Vec::new(), parent: Vec::new() };
        let reach = u32::from(diagonal);
        let (mut above, mut here) = (0, 0);
        for y in 0..h {
            let mut x = 0;
            while x < w {
                if !on(y * w + x) {
                    x += 1;
                    continue;
                }
                let x0 = x;
                while x < w && on(y * w + x) {
                    x += 1;
                }
                g.parent.push(g.runs.len() as u32);
                g.runs.push(Run { y: y as u32, x0: x0 as u32, x1: x as u32 - 1 });
            }
            // Join with the row above: both lists run left to right.
            let (mut a, mut b) = (above, here);
            while a < here && b < g.runs.len() {
                let (ra, rb) = (&g.runs[a], &g.runs[b]);
                let (a_end, b_end) = (ra.x1, rb.x1);
                if ra.x0 <= rb.x1 + reach && rb.x0 <= ra.x1 + reach {
                    g.join(a as u32, b as u32);
                }
                if a_end < b_end { a += 1 } else { b += 1 }
            }
            above = here;
            here = g.runs.len();
        }
        g
    }

    fn find(&mut self, i: u32) -> u32 {
        root_of(&mut self.parent, i)
    }

    fn join(&mut self, a: u32, b: u32) {
        unite(&mut self.parent, a, b);
    }

    /// The group of every run, numbered from 0, and how many groups there are.
    fn numbered(&mut self) -> (Vec<u32>, usize) {
        // A group's root is its first run, so it already has its number when the others come by.
        let (mut of, mut count) = (vec![0u32; self.runs.len()], 0);
        for i in 0..self.runs.len() {
            let root = self.find(i as u32) as usize;
            if root == i {
                of[i] = count;
                count += 1;
            } else {
                of[i] = of[root];
            }
        }
        (of, count as usize)
    }
}

fn root_of(parent: &mut [u32], mut i: u32) -> u32 {
    while parent[i as usize] != i {
        let up = parent[parent[i as usize] as usize];
        parent[i as usize] = up;
        i = up;
    }
    i
}

fn unite(parent: &mut [u32], a: u32, b: u32) {
    let (a, b) = (root_of(parent, a), root_of(parent, b));
    if a != b {
        parent[a.max(b) as usize] = a.min(b);
    }
}

fn darkest(p: [u8; 3]) -> u8 {
    p[0].min(p[1]).min(p[2])
}

/// The pixels straight above, below, left and right of `i`.
fn beside(i: usize, w: usize, h: usize) -> impl Iterator<Item = usize> {
    let (x, y) = (i % w, i / w);
    [(x > 0).then(|| i - 1), (x + 1 < w).then_some(i + 1), (y > 0).then(|| i - w), (y + 1 < h).then_some(i + w)].into_iter().flatten()
}

/// `mask` shrunk (`keep_all`) or grown by `r` pixels each way; outside the page counts as set.
fn spread(mask: &[bool], w: usize, h: usize, r: usize, keep_all: bool) -> Vec<bool> {
    // Shrinking is growing the unset part.
    let hit = !keep_all;
    let mut rows = vec![!hit; w * h];
    for y in 0..h {
        let (from, to) = (&mask[y * w..(y + 1) * w], &mut rows[y * w..(y + 1) * w]);
        // Whole stretches at once: a page is mostly long ones.
        let mut x = 0;
        while x < w {
            if from[x] != hit {
                x += 1;
                continue;
            }
            let x0 = x;
            while x < w && from[x] == hit {
                x += 1;
            }
            to[x0.saturating_sub(r)..(x + r).min(w)].fill(hit);
        }
    }
    let mut out = vec![!hit; w * h];
    let mut last = vec![usize::MAX; w]; // the nearest hit row at or above, per column
    for y in 0..h + r {
        if y < h {
            for (x, l) in last.iter_mut().enumerate() {
                if rows[y * w + x] == hit {
                    *l = y;
                }
            }
        }
        // Row y - r is settled once rows up to y are known.
        if y >= r {
            let to = y - r;
            for (o, l) in out[to * w..(to + 1) * w].iter_mut().zip(&last) {
                if *l != usize::MAX && *l + r >= to {
                    *o = hit;
                }
            }
        }
    }
    out
}

/// The colour of the paper: white, or the off-white of a scan. That has to be what most of the page's
/// sides are, and nothing on the page may be clearly whiter: a pale sky with white bubbles isn't paper.
fn paper(img: &RgbImage) -> [u8; 3] {
    let (w, h) = img.dimensions();
    let mut seen = [0u32; 256];
    for y in 0..h {
        for x in [0, 1, 2, w - 3, w - 2, w - 1] {
            seen[darkest(img.get_pixel(x, y).0) as usize] += 1;
        }
    }
    let around = |v: usize| seen[v.saturating_sub(3)..(v + 4).min(256)].iter().sum::<u32>();
    let top = (195..256).max_by_key(|v| around(*v)).unwrap_or(255);
    if top >= 248 || around(top) * 5 < h * 6 {
        return [255; 3];
    }
    let (mut sum, mut like, mut whiter, mut all) = ([0u64; 3], 0u64, 0u64, 0u64);
    for p in img.pixels().step_by(13) {
        let lo = darkest(p.0) as usize;
        all += 1;
        whiter += u64::from(lo > top + 10);
        if lo.abs_diff(top) <= 3 {
            like += 1;
            (0..3).for_each(|c| sum[c] += u64::from(p.0[c]));
        }
    }
    let mean = sum.map(|s| (s / like.max(1)) as u8);
    // Paper goes yellow, never blue or pink.
    let papery = mean[0] + 3 >= mean[1] && mean[1] + 3 >= mean[2] && mean[0] - mean[2].min(mean[0]) < 50;
    if whiter * 100 > all * 3 || !papery { [255; 3] } else { mean }
}

/// Turns the page's gaps dark. False when there are none (full-colour art to the edges): the page is
/// then unchanged.
pub fn darken(img: &mut RgbImage) -> bool {
    let (w, h) = (img.width() as usize, img.height() as usize);
    if w < 64 || h < 8 {
        return false;
    }
    let paper = paper(img);
    let level = darkest(paper) - SLACK;
    let lo: Vec<u8> = img.pixels().map(|p| darkest(p.0)).collect();
    // How wide a page is: half of it, in a double spread.
    let page = if w > h { w / 2 } else { w };
    // White with some room around it: a hairline break in a bubble's outline doesn't let it in.
    let room = (page / 350).clamp(1, 5);
    let white: Vec<bool> = lo.iter().map(|v| *v >= level).collect();
    let open = spread(&white, w, h, room, true);
    let mut trust = true;
    let mut gap = loop {
        let Some((mut gap, trusted)) = gutters(img, &open, &lo, w, h, page, room, trust) else { return false };
        // Back out to the white right up to the lines.
        let near = spread(&gap, w, h, room + 1, false);
        for i in 0..w * h {
            gap[i] = near[i] && white[i];
        }
        drop(near);
        // Then into the notches of a spiky outline. Not into white with room of its own: that's the
        // inside of a bubble, behind a break in its outline.
        let steps = (w / 60).max(4);
        let rim = (0..w * h).filter(|&i| gap[i] && beside(i, w, h).any(|j| white[j] && !gap[j])).collect();
        creep(&mut gap, |i| white[i] && !open[i], w, h, steps, rim);
        pockets(&mut gap, &white, &open, &lo, w, h);
        cut_off(&mut gap, &lo, level, w, h, page);
        if !book(w, h) {
            break gap;
        }
        let parted = frames(&mut gap, &lo, w, h, page);
        if parted || !trusted {
            bites(&mut gap, w, h, page);
            break gap;
        }
        trust = false;
    };
    drop((white, open));

    let rim = rim_of(&gap, &lo, level, w, h);
    let mut turned = lettering(img, &mut gap, &rim, &lo, level, w, h);
    let thick = thick_art(&gap, w, h);
    let mut patches = bursts(&gap, &thick, &lo, w, h);
    patches.iter().for_each(|p| p.leave(&gap, &mut turned, w));
    let words = torn(&mut gap, &mut turned, &lo, level, w, h);
    words.iter().for_each(|p| p.leave(&gap, &mut turned, w));
    let halos = halo(img, &gap, &mut turned, &thick, w, h);
    halos.iter().for_each(|p| p.leave(&gap, &mut turned, w));
    patches.extend(words);
    patches.extend(halos);
    specks(&mut gap, &turned, &lo, level, w, h);
    let fade = fade(&gap, &rim, &turned, &lo, level, w, h);
    drop(lo);

    // As it would be on pure white paper.
    let clean = |p: [u8; 3]| [0, 1, 2].map(|c| if paper[c] == 255 { f32::from(p[c]) } else { (f32::from(p[c]) * 255.0 / f32::from(paper[c])).min(255.0) });
    // Fades first: what they change is done, and the lines leave it alone.
    for &(at, share) in &fade {
        let i = at as usize;
        let p = img.get_pixel_mut((i % w) as u32, (i / w) as u32);
        p.0 = clean(p.0).map(|c| (c - share * (255.0 - DARK)).max(share * DARK) as u8);
        turned[i] = LEFT;
    }
    // Half line, half page white: take the white's share out, or lines get a pale rim.
    for &Edge { at, line, .. } in &rim {
        let i = at as usize;
        if gap[i] || turned[i] > LOOSE {
            continue;
        }
        let p = img.get_pixel_mut((i % w) as u32, (i / w) as u32);
        let c = clean(p.0);
        let line = f32::from(line);
        let share = (c[0].min(c[1]).min(c[2]) - line).max(0.0) / (255.0 - line).max(1.0);
        // Next to pale art there is no line to go by, only noise.
        let sure = ((235.0 - line) / 60.0).clamp(0.0, 1.0);
        p.0 = c.map(|c| (c - share * sure * (255.0 - DARK)).max(0.0) as u8);
    }
    // Page white that stays white, blended with the dark at the soft edge. Worked out while it's still there.
    let mut stays: Vec<(usize, [u8; 3])> = Vec::new();
    for patch in &patches {
        patch.pixels(w, |i, cover| {
            if gap[i] {
                let p = img.get_pixel((i % w) as u32, (i / w) as u32).0;
                stays.push((i, p.map(|c| (DARK + (f32::from(c) - DARK) * f32::from(cover) / 255.0) as u8)));
            }
        });
    }
    for (i, p) in img.pixels_mut().enumerate() {
        if gap[i] {
            p.0 = [DARK as u8; 3];
        } else if (KEPT..TURNED).contains(&turned[i]) {
            // Letters in a colour that shows: only the white goes out of them, all the way through.
            let (c, ink) = (clean(p.0), f32::from(turned[i] - KEPT) * 4.0);
            let share = ((c[0].min(c[1]).min(c[2]) - ink) / (255.0 - ink)).max(0.0).powf(1.3); // a bit less, or thin letters get dim
            p.0 = c.map(|c| (c - share * (255.0 - DARK)).max(0.0) as u8);
        } else if turned[i] >= TURNED {
            // Light and dark change places, the hue stays: dark blue becomes light blue. That is a straight
            // line from the paper's white to the ink, so the soft edges of a letter come out right too.
            let c = clean(p.0);
            let (low, high) = (c[0].min(c[1]).min(c[2]), c[0].max(c[1]).max(c[2]));
            let gain = f32::from(turned[i]) / 100.0;
            // The faintest marks are noise.
            let seen = ((255.0 - low - 14.0) / 26.0).clamp(0.0, 1.0);
            p.0 = c.map(|c| (DARK + ((c + 255.0 - low - high) * gain * seen).clamp(0.0, 255.0) * (INK - DARK) / 255.0) as u8);
        }
    }
    for (i, white) in stays {
        // Where two of them overlap, the lighter one.
        let p = img.get_pixel_mut((i % w) as u32, (i / w) as u32);
        p.0 = [0, 1, 2].map(|c| p.0[c].max(white[c]));
    }
    true
}

/// How the side of an area runs down the page: straight like a panel's, or round like a bubble's.
#[derive(Clone, Copy, Default)]
struct Side {
    rows: u32,
    area: u64,
    /// Rows that belong to a straight stretch.
    straight: u32,
    // The stretch being followed: where it starts, its last row, and the slopes that still fit.
    y0: u32,
    x0: f32,
    y1: u32,
    slopes: (f32, f32),
    /// Its pixels.
    wide: u64,
}

impl Side {
    fn add(&mut self, y: u32, x: f32, wide: u32, w: usize) {
        self.rows += 1;
        self.area += u64::from(wide);
        let slack = (w as f32 / 500.0).max(1.5);
        if self.y1 + 1 == y && self.rows > 1 {
            let run = (y - self.y0) as f32;
            let (a, b) = (((x - self.x0 - slack) / run).max(self.slopes.0), ((x - self.x0 + slack) / run).min(self.slopes.1));
            if a <= b {
                (self.slopes, self.y1) = ((a, b), y);
                self.wide += u64::from(wide);
                return;
            }
        }
        self.finish(w);
        (self.y0, self.x0, self.y1, self.slopes, self.wide) = (y, x, y, (-0.4, 0.4), u64::from(wide));
    }

    fn finish(&mut self, w: usize) {
        let long = self.y1 + 1 - self.y0;
        // A margin is narrow, the end of a gutter between two rows of panels isn't tall. A big white
        // area at the side is part of a picture.
        let slim = self.wide * 4 <= u64::from(long) * w as u64 || long as usize * 12 <= w;
        if slim && self.rows > 1 && (long as usize * 14 >= w || long * 10 >= self.rows * 7) {
            self.straight += long;
        }
    }
}

/// How straight the outline of an area is, in pixels: a gutter runs along panel sides, a white shirt doesn't.
#[derive(Clone, Copy, Default)]
struct Walls {
    /// Its left and right ends, row by row, and those on a straight line down the page. Not the page's own sides.
    down: (u32, u32),
    /// What it ends at above and below, and the level stretches of that.
    level: (u32, u32),
}

impl Walls {
    /// How much of it is straight, 0 to 100.
    fn straight(&self) -> u32 {
        (self.down.1 + self.level.1) * 100 / (self.down.0 + self.level.0).max(1)
    }
}

/// The walls of each of the areas that `runs` belong to and that are `wanted`; none for the others.
fn walls(runs: &[Run], of: &[u32], wanted: &[bool], w: usize, page: usize) -> Vec<Walls> {
    /// The straight wall an end of a run is part of: its first row, where it was there, and the slopes that still fit.
    #[derive(Clone, Copy)]
    struct Wall {
        y0: u32,
        x0: f32,
        slopes: (f32, f32),
        goes_on: bool,
    }
    let (long, flat, slack) = ((page / 25) as u32, (page / 100) as u32, (page as f32 / 500.0).max(1.5));
    let mut out = vec![Walls::default(); wanted.len()];
    // What touches a run is of the same area, so the others can be left out.
    let (runs, of): (Vec<Run>, Vec<u32>) = runs.iter().zip(of).filter(|(_, k)| wanted[**k as usize]).unzip();
    let mut found: Vec<[Wall; 2]> = Vec::with_capacity(runs.len());
    // The runs of the row above, and the first of them that reaches this far to the right.
    let (mut above, mut from) = (0..0, 0);
    let mut here = 0;
    for (k, r) in runs.iter().enumerate() {
        if k > 0 && runs[k - 1].y != r.y {
            above = if runs[k - 1].y + 1 == r.y { here..k } else { k..k };
            (here, from) = (k, above.start);
        }
        while from < above.end && runs[from].x1 < r.x0 {
            from += 1;
        }
        let mut level = |stretch: u32| {
            let l = &mut out[of[k] as usize].level;
            *l = (l.0 + stretch, l.1 + if stretch >= flat { stretch } else { 0 });
        };
        let mut both = [r.x0, r.x1].map(|x| Wall { y0: r.y, x0: x as f32, slopes: (-0.4, 0.4), goes_on: false });
        let mut at = r.x0;
        for j in (from..above.end).take_while(|j| runs[*j].x0 <= r.x1) {
            level(runs[j].x0.saturating_sub(at));
            at = at.max(runs[j].x1 + 1);
            for (e, x) in [r.x0 as f32, r.x1 as f32].into_iter().enumerate() {
                let old = &mut found[j][e];
                let tall = (r.y - old.y0) as f32;
                let slopes = (((x - old.x0 - slack) / tall).max(old.slopes.0), ((x - old.x0 + slack) / tall).min(old.slopes.1));
                if !old.goes_on && slopes.0 <= slopes.1 {
                    both[e] = Wall { slopes, ..*old };
                    old.goes_on = true;
                }
            }
        }
        level((r.x1 + 1).saturating_sub(at));
        found.push(both);
    }
    for ((r, both), area) in runs.iter().zip(&found).zip(&of) {
        for (wall, x) in both.iter().zip([r.x0, r.x1]) {
            if !wall.goes_on && x > 0 && (x as usize) < w - 1 {
                let (tall, down) = (r.y + 1 - wall.y0, &mut out[*area as usize].down);
                *down = (down.0 + tall, down.1 + if tall >= long { tall } else { 0 });
            }
        }
    }
    out
}

/// A piece of white that may be gutter, and what tells.
#[derive(Clone, Copy)]
struct Area {
    /// Rows where it touches the left and the right side of the page.
    sides: [Side; 2],
    sharp: u32,
    soft: u32,
    /// The same above and below it, but by how bright it looks: a blue glow has dark channels too.
    edges: u32,
    glows: u32,
    x0: u32,
    x1: u32,
    y0: u32,
    y1: u32,
}

/// The areas of `open` that are gutters, or None when the page has none. And whether one of them is only good
/// with `trust`, see `judge`.
#[expect(clippy::too_many_arguments)]
fn gutters(img: &RgbImage, open: &[bool], lo: &[u8], w: usize, h: usize, page: usize, room: usize, trust: bool) -> Option<(Vec<bool>, bool)> {
    let mut areas = Groups::new(|i| open[i], w, h, false);
    let (of, count) = areas.numbered();
    let mut stats = vec![Area { sides: [Side::default(); 2], sharp: 0, soft: 0, edges: 0, glows: 0, x0: u32::MAX, x1: 0, y0: u32::MAX, y1: 0 }; count];
    let far = room + 4;
    // Something clearly darker close by, in any direction (panel lines are often a little slanted).
    let line_near = |x: usize, y: usize| (y.saturating_sub(far)..(y + far + 1).min(h)).any(|ny| lo[ny * w + x.saturating_sub(far)..ny * w + (x + far + 1).min(w)].iter().any(|v| *v < 190));
    for (run, area) in areas.runs.iter().zip(&of) {
        let (y, x0, x1) = (run.y as usize, run.x0 as usize, run.x1 as usize);
        let s = &mut stats[*area as usize];
        (s.x0, s.x1, s.y0, s.y1) = (s.x0.min(run.x0), s.x1.max(run.x1), s.y0.min(run.y), run.y);
        if x0 == 0 {
            s.sides[0].add(run.y, x1 as f32, run.x1 + 1, w);
        }
        if x1 == w - 1 {
            s.sides[1].add(run.y, x0 as f32, run.x1 + 1 - run.x0, w);
        }
        // A gap ends at a line or at art. White that fades out is a glow or a sky inside a picture.
        for end in [Some(x0).filter(|x| *x > 0), Some(x1).filter(|x| *x < w - 1)].into_iter().flatten() {
            if line_near(end, y) { s.sharp += 1 } else { s.soft += 1 }
        }
        for x in (x0.next_multiple_of(8)..=x1).step_by(8) {
            for (up, end) in [(true, y > 0 && !open[(y - 1) * w + x]), (false, y + 1 < h && !open[(y + 1) * w + x])] {
                if end {
                    let dark = (1..=far).filter_map(|d| if up { y.checked_sub(d) } else { Some(y + d).filter(|y| *y < h) }).any(|ny| {
                        let p = img.get_pixel(x as u32, ny as u32).0;
                        u32::from(p[0]) * 3 + u32::from(p[1]) * 6 + u32::from(p[2]) < 1900
                    });
                    if dark { s.edges += 1 } else { s.glows += 1 }
                }
            }
        }
    }
    stats.iter_mut().for_each(|s| s.sides.iter_mut().for_each(|side| side.finish(w)));
    // What doesn't reach the edge of the page isn't a gutter, or one for later: see `cut_off`.
    let outer: Vec<bool> = stats.iter().map(|s| s.x0 == 0 || s.x1 as usize == w - 1 || s.y0 == 0 || s.y1 as usize == h - 1).collect();
    let walls = walls(&areas.runs, &of, &outer, w, page);
    let likely = likely(&stats, w);
    let framed = framed(&areas, &of, &likely, &outer, open, lo, w, h, page / 60 + 2 * room);
    let judge = |trust: bool| judge(&likely, &stats, &walls, &framed, open, w, h, page, trust);
    let is_gap = judge(trust);
    let trusted = trust && is_gap != judge(false);
    if !is_gap.contains(&true) {
        return None;
    }
    let mut gap = vec![false; w * h];
    for (r, area) in areas.runs.iter().zip(&of) {
        if is_gap[*area as usize] {
            gap[r.y as usize * w + r.x0 as usize..=r.y as usize * w + r.x1 as usize].fill(true);
        }
    }
    Some((gap, trusted))
}

/// How much of each `outer` area's outline, 0 to 100, has nothing but a line between it and another area at a side
/// of the page. Two gutters always have a panel between them, so that is the white inside a panel's frame.
#[expect(clippy::too_many_arguments)]
fn framed(areas: &Groups, of: &[u32], likely: &[bool], outer: &[bool], open: &[bool], lo: &[u8], w: usize, h: usize, reach: usize) -> Vec<u32> {
    let mut rows = vec![0u32; h + 1];
    areas.runs.iter().for_each(|r| rows[r.y as usize + 1] += 1);
    (0..h).for_each(|y| rows[y + 1] += rows[y]);
    let area_at = |i: usize| {
        let row = rows[i / w] as usize;
        of[row + areas.runs[row..rows[i / w + 1] as usize].partition_point(|r| (r.x1 as usize) < i % w)]
    };
    let count = likely.len();
    let mut at_side = vec![0u32; count];
    for (r, area) in areas.runs.iter().zip(of) {
        at_side[*area as usize] += u32::from(r.x0 == 0 || r.x1 as usize == w - 1);
    }
    // Per area: the places looked at, and those with a neighbour across a line.
    let mut seen = vec![(0u32, 0u32); count];
    let mut look = |area: u32, out: &mut dyn Iterator<Item = usize>| {
        seen[area as usize].0 += 1;
        let mut line = false;
        for i in out {
            line |= lo[i] < 190;
            if open[i] {
                let other = area_at(i);
                // The one with more of the page's side is the gutter.
                seen[area as usize].1 += u32::from(line && other != area && likely[other as usize] && at_side[other as usize] > at_side[area as usize]);
                break;
            }
        }
    };
    for (r, &area) in areas.runs.iter().zip(of).filter(|(_, area)| outer[**area as usize]) {
        let (y, x0, x1) = (r.y as usize, r.x0 as usize, r.x1 as usize);
        if y.is_multiple_of(4) {
            look(area, &mut (x0.saturating_sub(reach)..x0).rev().map(|x| y * w + x));
            look(area, &mut (x1 + 1..(x1 + reach).min(w)).map(|x| y * w + x));
        }
        for x in (x0.next_multiple_of(4)..=x1).step_by(4) {
            if y > 0 && !open[(y - 1) * w + x] {
                look(area, &mut (y.saturating_sub(reach)..y).rev().map(|y| y * w + x));
            }
            if y + 1 < h && !open[(y + 1) * w + x] {
                look(area, &mut (y + 1..(y + reach).min(h)).map(|y| y * w + x));
            }
        }
    }
    seen.into_iter().map(|(all, near)| near * 100 / all.max(1)).collect()
}

/// The areas shaped like a gutter where they reach the left and right side of the page.
fn likely(stats: &[Area], w: usize) -> Vec<bool> {
    let (wide, tall) = (w as u32, (w / 60).max(6) as u32);
    stats
        .iter()
        .map(|s| {
            let [left, right] = s.sides;
            let across = left.rows.min(right.rows) >= tall;
            // A margin is long, the end of a gutter is flat. Anything smaller is a patch of a picture.
            let shaped = |side: Side| side.rows * 8 >= wide || side.area >= 3 * u64::from(side.rows).pow(2);
            let margin = |side: Side| side.rows >= tall && side.straight * 2 >= side.rows && shaped(side);
            // A streak of light across a picture glows on both sides.
            let light = s.glows > (s.edges + s.glows) * 3 / 4;
            (across && !light || margin(left) || margin(right)) && s.soft * 5 <= (s.sharp + s.soft) * 2
        })
        .collect()
}

/// Which of the areas are gutters, given those `likely` to be. `trust` takes a margin that is one with the
/// white of open panels, too: only good when `frames` can part them after.
#[expect(clippy::too_many_arguments)]
fn judge(likely: &[bool], stats: &[Area], walls: &[Walls], framed: &[u32], open: &[bool], w: usize, h: usize, page: usize, trust: bool) -> Vec<bool> {
    let (wide, high, size) = (w as u32, h as u32, page as u32);
    let tall = (w / 60).max(6) as u32;
    let rows = |s: &Area| s.sides.map(|side| side.rows);
    let extent = |s: &Area| (s.x1 + 1 - s.x0, s.y1 + 1 - s.y0);
    let level = |a: u32, b: u32| a.abs_diff(b) * 50 <= size;
    // Hardly any of its ends fade out.
    let clean = |s: &Area| s.soft * 8 <= s.sharp + s.soft;
    // One that touches only one side of the page may be white of a picture that runs off it. This can't.
    let sure = |s: &Area| {
        let [left, right] = rows(s);
        left.min(right) >= tall || left.max(right) * 5 >= high * 3 || extent(s).1 * 10 >= high * 9
    };
    let gutters: Vec<&Area> = stats.iter().zip(likely).filter(|(s, gap)| **gap && sure(s)).map(|(s, _)| s).collect();
    let stays = |k: usize| {
        let (s, straight, ends) = (&stats[k], walls[k].straight(), stats[k].sharp + stats[k].soft);
        let down = extent(s).1;
        // A glow or a swoosh.
        let glow = s.soft * 4 > ends && straight < 30;
        let flat = down * 10 <= size;
        // Cut off by a bubble from a gutter that starts or ends at the same height.
        let lines_up = !book(w, h) && straight >= 55 && gutters.iter().any(|g| extent(g).0 == wide && (level(g.y0, s.y0) || level(g.y1, s.y1)));
        let end = s.y0 == 0 || s.y1 + 1 == high || flat;
        let neat = (clean(s) || flat && s.edges > s.glows * 3) && straight >= 75 && end && (!gutters.is_empty() || down * 3 >= high || flat && band(open, s, w, page));
        !glow && (sure(s) || lines_up || neat)
    };
    let joins = |k: usize| {
        let (s, walls, ends) = (&stats[k], walls[k], stats[k].sharp + stats[k].soft);
        let ([left, right], (across, down)) = (rows(s), extent(s));
        let (at_side, at_end) = (left.max(right) > 0, s.y0 == 0 || s.y1 + 1 == high);
        // What is left of a gutter at the very top or bottom of the page.
        if left.min(right) > 0 && at_end && walls.level.1 * 10 >= walls.level.0 * 9 && (down * 6 <= size || ends * 5 < down) {
            return true;
        }
        if at_side && s.edges > s.glows * 3 && across * 5 >= size && (!book(w, h) && !at_end || book(w, h) && !gutters.is_empty()) && band(open, s, w, page) {
            return true;
        }
        if book(w, h) && at_end && !at_side && down * 10 >= size * 3 && band(open, s, w, page) {
            return true;
        }
        if !clean(s) || !at_side && !at_end {
            return false;
        }
        // Something in front of its end, but for that all across.
        let nearly = at_end && left.min(right) == 0 && left.max(right) > 0 && across * 10 >= wide * 9 && walls.straight() >= 50;
        // Two halves with a bubble in between.
        let half = |s: &Area, other: &Area| s.x0 == 0 && other.x1 + 1 == wide && other.x0 > 0;
        let other = |o: &&Area| clean(o) && (half(s, o) || half(o, s)) && level(o.y0, s.y0) && level(o.y1, s.y1);
        let pair = left.max(right) >= tall && left.max(right) * 10 >= down * 9 && down * 12 >= size && stats.iter().any(|o| other(&o));
        let edge = |side: Side| side.rows * 14 >= size && side.straight * 10 >= side.rows * 9;
        let corner = at_side && at_end && !gutters.is_empty() && s.sides.into_iter().any(edge) && walls.straight() >= 75;
        // Gutters that go around panels, with something in front of where they reach the side.
        let network = book(w, h) && walls.straight() >= 82 && across.max(down) * 8 >= size * 5;
        let open_panels = trust && book(w, h) && s.sides.iter().any(|side| side.rows * 20 >= high * 19 && side.straight * 5 >= side.rows * 2);
        nearly || pair || corner || network || open_panels
    };
    // More than a bit of it just a line away from a gutter is the white inside a frame.
    (0..stats.len()).map(|k| framed[k] < 8 && if likely[k] { stays(k) } else { joins(k) }).collect()
}

/// Pages of a book have panels in rows and columns. A webtoon's stand one below the other on a long strip.
fn book(w: usize, h: usize) -> bool {
    h * 5 < w * 11
}

/// Whether an area is one narrow band with straight sides, flat or slanted, from end to end.
fn band(open: &[bool], s: &Area, w: usize, page: usize) -> bool {
    let down = s.y1 - s.y0 > s.x1 - s.x0;
    let ((first, last), (from, to)) = if down { ((s.y0, s.y1), (s.x0, s.x1)) } else { ((s.x0, s.x1), (s.y0, s.y1)) };
    let is_open = |line: u32, k: u32| if down { open[line as usize * w + k as usize] } else { open[k as usize * w + line as usize] };
    let mut sides = [Side::default(); 2];
    let (mut thickest, mut lines) = (0, 0);
    for line in first..=last {
        let Some(a) = (from..=to).find(|k| is_open(line, *k)) else { continue };
        let b = (a..=to).rev().find(|k| is_open(line, *k)).unwrap_or(a);
        thickest = thickest.max(b - a + 1);
        lines += 1;
        sides[0].add(line, a as f32, 0, page);
        sides[1].add(line, b as f32, 0, page);
    }
    sides.iter_mut().for_each(|side| side.finish(page));
    thickest as usize * 12 <= page && sides.iter().all(|side| side.straight * 5 >= lines * 4)
}

/// Where a panel has no line at the side of the page, its white runs out into the margin, and the dark
/// would run in and stop wherever the drawing starts. The panel ends where those above and below it do, so
/// there the dark stops as well: along a straight line, as if the line had been drawn. False when there was
/// nothing to part, or it didn't work out.
fn frames(gap: &mut [bool], lo: &[u8], w: usize, h: usize, page: usize) -> bool {
    /// A straight piece of the margin's inner edge: its first and last row, and how far from the side it is there.
    #[derive(Clone, Copy)]
    struct Edge {
        y0: usize,
        y1: usize,
        x0: usize,
        x1: usize,
    }
    /// An open panel: its rows, and how far from the side it starts in the first and the last of them.
    struct Opening {
        rows: std::ops::Range<usize>,
        line: (f32, f32),
        /// The same for the rows above and below it.
        beside: usize,
    }
    let (long, slack) = (page / 18, (page / 400).max(2));
    let mut found: [Vec<Opening>; 2] = [Vec::new(), Vec::new()];
    // How far apart panels are, one below the other.
    let mut apart: Vec<usize> = Vec::new();
    for (side, openings) in found.iter_mut().enumerate() {
        let at = |x: usize, y: usize| y * w + if side == 0 { x } else { w - 1 - x };
        // How far the dark runs in, stepping over letters.
        let letter = page / 60;
        let deep: Vec<usize> = (0..h)
            .map(|y| {
                let (mut end, mut x) = (0, 0);
                while x < w && x <= end + letter {
                    x += 1;
                    if gap[at(x - 1, y)] {
                        end = x;
                    }
                }
                end
            })
            .collect();
        let mut edges: Vec<Edge> = Vec::new();
        let mut y0 = 0;
        for y in 1..=h {
            // A little off now and then, over a long way: panels are seldom quite straight.
            if y < h && deep[y].abs_diff(deep[y - 1]) <= slack && deep[y].abs_diff(deep[y0]) <= slack + (y - y0) / 12 {
                continue;
            }
            if y - y0 >= long && deep[y0] > slack {
                edges.push(Edge { y0, y1: y - 1, x0: deep[y0], x1: deep[y - 1] });
            }
            y0 = y;
        }
        // The side of a tail, a hand or a drawing can be straight for a bit too. Those are short, and a little
        // off the line of the panels.
        let long = |e: &Edge| (e.y1 - e.y0) * 4 >= page;
        let sides: Vec<usize> = edges.iter().filter(|e| long(e) && e.x0 * 3 < page).map(|e| e.x0).collect();
        let deepest = sides.iter().max().map_or(0, |x| x + page / 20);
        edges.retain(|e| {
            let straight = e.x0.abs_diff(e.x1) * 20 <= e.y1 - e.y0;
            let in_line = sides.iter().any(|x| e.x0.abs_diff(*x) * 100 <= page);
            long(e) || straight && (in_line || e.x0 > deepest && (e.y1 - e.y0) * 10 >= page)
        });
        // The page's own top and bottom are a neighbour that is always in line.
        let mut check = |above: Option<Edge>, below: Option<Edge>| {
            let line = match (above, below) {
                (Some(a), Some(b)) => (a.x1, b.x0),
                (Some(a), None) => (a.x1, a.x1),
                (None, Some(b)) => (b.x0, b.x0),
                (None, None) => return,
            };
            let mut rows = above.map_or(0, |e| e.y1 + 1)..below.map_or(h, |e| e.y0);
            let aligned = line.0.abs_diff(line.1) * 60 <= page;
            let line = (line.0 as f32, if aligned { line.1 } else { line.0 } as f32);
            let edge = |y: usize, rows: &std::ops::Range<usize>| (line.0 + (line.1 - line.0) * (y - rows.start) as f32 / rows.len() as f32) as usize;
            let is_open = |y: usize, rows: &std::ops::Range<usize>| deep[y] > edge(y, rows) + page / 150;
            if !aligned || below.is_none() && above.is_some() && rows.clone().any(|y| deep[y] == 0) {
                // Only as far as the opening right below the upper one goes.
                let mut end = rows.start;
                while end < rows.end && (end..(end + page / 20).min(rows.end)).any(|y| is_open(y, &rows)) {
                    end += 1;
                }
                rows.end = end;
            }
            if rows.len() * 9 < page || line.0 as usize * 3 > page {
                return;
            }
            // Open for a good part of its height, and to a drawing.
            let open = rows.clone().filter(|&y| is_open(y, &rows)).count();
            let drawn = |y: usize| (0..w).step_by(4).filter(|x| lo[at(*x, y)] < 128).count() * 4;
            let ink: usize = rows.clone().step_by(4).map(|y| drawn(y) * 4).sum();
            let cut = |y: usize| deep[y] * 10 < w * 9;
            if open * 4 > rows.len() && ink * 50 > rows.len() * w && (rows.start > 0 || cut(0)) && (rows.end < h || cut(h - 1)) {
                // Words and strands of hair a bit outside of that take the frame with them.
                let outside = rows
                    .clone()
                    .filter_map(|y| {
                        let x = (0..edge(y, &rows)).find(|x| !gap[at(*x, y)] && lo[at(*x, y)] < 128)?;
                        (x..x + letter).any(|x| gap[at(x, y)]).then_some(x)
                    })
                    .filter(|x| x * 12 + page > line.0 as usize * 12)
                    .collect::<Vec<_>>();
                let reach = outside.iter().min().map_or(0.0, |x| (line.0.min(line.1) + (page / 80) as f32 - *x as f32).max(0.0));
                let reach = if outside.len() * 8 > rows.len() { reach } else { 0.0 };
                let beside = line.0.max(line.1) as usize + page / 100;
                openings.push(Opening { rows, line: (line.0 - reach, line.1 - reach), beside });
            }
        };
        for pair in edges.windows(2) {
            let line = pair[0].x1.max(pair[1].x0) + page / 50;
            let (from, to) = (pair[0].y1 + 1, pair[1].y0);
            let open = (from..to).filter(|&y| deep[y] > line).count();
            if to - from <= page / 100 || open * 10 >= (to - from) * 7 {
                apart.push(to - from);
            }
        }
        for n in 0..=edges.len() {
            check(n.checked_sub(1).map(|n| edges[n]), edges.get(n).copied());
        }
    }
    let line_at = |o: &Opening, y: usize| {
        let on = (y as f32 - o.rows.start as f32) / o.rows.len() as f32;
        if o.rows.contains(&y) { (o.line.0 + (o.line.1 - o.line.0) * on).max(0.0) as usize } else { o.beside }
    };
    // As high as the gutters of the page are, it is one, with bubbles in it.
    let thin = |high: usize| apart.iter().any(|a| a * 5 < high * 2) || high * 4 >= page;
    found.iter_mut().for_each(|openings| openings.retain(|o| thin(o.rows.len())));
    let more = page / 20;
    let mut held = found.iter().any(|openings| !openings.is_empty());
    for side in 0..2 {
        for o in &found[side] {
            // Everything the white of the panel reaches, up to a frame at the other side as well.
            let other = found[1 - side].iter().find(|p| p.rows.start.abs_diff(o.rows.start) < more && p.rows.end.abs_diff(o.rows.end) < more);
            let inside = |i: usize| {
                let (x, y) = if side == 0 { (i % w, i / w) } else { (w - 1 - i % w, i / w) };
                x >= line_at(o, y) && other.is_none_or(|p| w - 1 - x >= line_at(p, y))
            };
            let mut taken: Vec<usize> = Vec::new();
            for y in o.rows.clone() {
                let x = line_at(o, y);
                let i = y * w + if side == 0 { x } else { w - 1 - x };
                if gap[i] {
                    gap[i] = false;
                    taken.push(i);
                }
            }
            let (mut next, mut out) = (0, false);
            while next < taken.len() && !out {
                for j in beside(taken[next], w, h) {
                    if gap[j] && inside(j) {
                        gap[j] = false;
                        taken.push(j);
                        // On into a gutter or the other margin: it isn't a panel after all.
                        let (x, y) = (j % w, j / w);
                        out |= y + more < o.rows.start || y > o.rows.end + more || (if side == 0 { x + 1 == w } else { x == 0 });
                    }
                }
                next += 1;
            }
            if out {
                taken.into_iter().for_each(|i| gap[i] = true);
                held = false;
            }
        }
    }
    held
}

/// Where the line of a panel has a break, or a drawing has no line at all, the dark gets into the picture
/// from a gutter that goes past. So what lies on the far side of the gutter's edge has to look like a gutter
/// too, with straight sides, or it stays as it was. The dark then ends in line with that edge.
fn bites(gap: &mut [bool], w: usize, h: usize, page: usize) {
    let runs = Groups::new(|i| gap[i], w, h, false).runs;
    let mut rows = vec![0; h + 1];
    runs.iter().for_each(|r| rows[r.y as usize + 1] += 1);
    (0..h).for_each(|y| rows[y + 1] += rows[y]);
    // The runs that one touches in the row above or below it.
    let next_to = |k: usize, up: bool| {
        let r = &runs[k];
        let row = if up { (r.y as usize).wrapping_sub(1) } else { r.y as usize + 1 };
        let row = if row < h { rows[row]..rows[row + 1] } else { 0..0 };
        let first = row.start + runs[row.clone()].partition_point(|o| o.x1 < r.x0);
        let last = row.start + runs[row].partition_point(|o| o.x0 <= r.x1);
        first..last
    };
    let (edge, most) = ((page / 60) as u32, (page * page / 6) as u32);
    let mut seen = vec![u32::MAX; runs.len()];
    let mut turn = 0;
    let mut gone = vec![false; runs.len()];
    let wide = |r: &Run| (r.x1 + 1 - r.x0) as usize;
    // The edges of gutters first, and the smallest piece beyond them. Then narrow gutters that open into
    // something wide, the largest piece.
    for (slits, up) in [(false, true), (false, false), (true, true), (true, false)] {
        for k in 0..runs.len() {
            let k = if slits == up { runs.len() - 1 - k } else { k };
            let beyond = next_to(k, up);
            // The gutter a bit further in: its edge is seldom quite level.
            let body = (0..page / 150).fold(k, |n, _| next_to(n, !up).max_by_key(|o| wide(&runs[*o])).unwrap_or(n));
            for j in beyond.clone() {
                // The gutter's edge on either side of the way out.
                let left = if j == beyond.start { runs[k].x0.min(runs[body].x0) } else { runs[j - 1].x1 + 1 };
                let right = if j + 1 == beyond.end { runs[k].x1.max(runs[body].x1) } else { runs[j + 1].x0 - 1 };
                let slit = || {
                    wide(&runs[k]) * 30 < page && wide(&runs[k]) > 2 && wide(&runs[j]) > wide(&runs[k]) * 3 && {
                        let far = (0..page / 25).fold(k, |n, _| next_to(n, !up).max_by_key(|o| wide(&runs[*o])).unwrap_or(n));
                        wide(&runs[far]) <= wide(&runs[k]) * 2 && wide(&runs[k]) <= wide(&runs[far]) * 2 && runs[far].y.abs_diff(runs[k].y) as usize == page / 25
                    }
                };
                let level = || wide(&runs[body]) * 8 >= page && runs[j].x0.saturating_sub(left).max(right.saturating_sub(runs[j].x1)) >= edge;
                let way_out = if slits { slit() } else { level() };
                if !way_out {
                    continue;
                }
                turn += 1;
                let (mut all, mut area, mut next) = (vec![j], 0, 0);
                seen[j] = turn;
                let ends = loop {
                    let Some(&n) = all.get(next) else { break true };
                    let r = &runs[n];
                    area += r.x1 + 1 - r.x0;
                    if area > most || r.x0 == 0 || r.x1 as usize == w - 1 || r.y == 0 || r.y as usize == h - 1 {
                        break false;
                    }
                    for way in [true, false] {
                        for o in next_to(n, way).filter(|o| if up { runs[*o].y < runs[k].y } else { runs[*o].y > runs[k].y }) {
                            if seen[o] != turn {
                                seen[o] = turn;
                                all.push(o);
                            }
                        }
                    }
                    next += 1;
                };
                if !ends || area as usize * 1500 < page * page || !slits && all.iter().any(|n| gone[*n]) {
                    continue;
                }
                all.sort_unstable();
                // Where the gutter itself is that high elsewhere, this is the part of it behind a sound effect.
                let (top, bottom) = (runs[all[0]].y as usize, runs[all[all.len() - 1]].y as usize);
                let also = |y: usize| (rows[y]..rows[y + 1]).any(|o| wide(&runs[o]) * 7 >= page && seen[o] != turn);
                if (1..4).filter(|q| also(top + (bottom - top) * q / 4)).count() > 1 {
                    continue;
                }
                let part: Vec<Run> = all.iter().map(|n| runs[*n]).collect();
                let tall = part[part.len() - 1].y + 1 - part[0].y;
                let narrow = (area as usize * 30) < tall as usize * page;
                let looks = |part: &[Run]| {
                    let walls = walls(part, &vec![0; part.len()], &[true], w, page)[0];
                    // A panel's level edge at the far end: that is a gutter as well.
                    let closed = !slits && walls.level.1 * 5 >= walls.level.0 * 2;
                    closed || walls.straight() >= if narrow { 35 } else { 45 }
                };
                // Words in it have outlines too. Those say nothing about its own.
                // The rest of a gutter between two bubbles, however spiky they are: open to it nearly all across, and
                // a panel's edge at the other end.
                let across = part.iter().map(|r| r.x1).max().unwrap_or(0) + 1 - part.iter().map(|r| r.x0).min().unwrap_or(0);
                // JPEG specks split the row in several.
                let way_in = || {
                    let near = all.iter().filter(|n| runs[**n].y.abs_diff(runs[k].y) == 1);
                    let to = near.map(|n| next_to(*n, !up)).filter(|o| !o.is_empty()).reduce(|a, b| a.start.min(b.start)..a.end.max(b.end));
                    to.map_or(0, |to| to.map(|o| wide(&runs[o])).sum())
                };
                let between = || (page.div_ceil(60)..=page / 6).contains(&(tall as usize)) && way_in() * 3 >= across as usize * 2 && far_edge(&part, up, page) >= 75;
                let crooked = !looks(&part) && !between() && !looks(&filled(&part, page / 15));
                if crooked {
                    // Letters can cover the gutter's edge. Then it is a bit further on, where the piece gets narrow.
                    let mut across = vec![0; tall as usize];
                    let from = |r: &Run| (if up { part[part.len() - 1].y - r.y } else { r.y - part[0].y }) as usize;
                    part.iter().for_each(|r| across[from(r)] += wide(r));
                    // Not through a narrow break into something wider: that is the drawing already.
                    let open = way_in() + page / 60;
                    let narrows = |n: &usize| across[..=*n].iter().all(|a| *a <= open) && across[*n] * 30 >= page && across.get(n + 1 + page / 400).is_none_or(|a| a * 2 <= across[*n]);
                    let lip = (0..(across.len() / 2).min(page / 40)).find(narrows).map_or(0, |n| n + across[n..].iter().take_while(|a| **a * 2 > across[n]).count());
                    all.into_iter().zip(&part).filter(|(_, r)| from(r) >= lip).for_each(|(n, _)| gone[n] = true);
                }
            }
        }
    }
    for (r, _) in runs.iter().zip(&gone).filter(|(_, gone)| **gone) {
        let start = r.y as usize * w;
        gap[start + r.x0 as usize..=start + r.x1 as usize].fill(false);
    }
}

/// The area with the small things that lie within it, like words: up to `most` pixels across.
fn filled(part: &[Run], most: usize) -> Vec<Run> {
    let (left, top) = (part.iter().map(|r| r.x0).min().unwrap_or(0), part[0].y);
    let right = part.iter().map(|r| r.x1).max().unwrap_or(0);
    // One pixel more all around, so what is outside is one area, the first.
    let (w, h) = ((right + 3 - left) as usize, (part[part.len() - 1].y + 3 - top) as usize);
    let mut on = vec![false; w * h];
    for r in part {
        let start = (r.y + 1 - top) as usize * w + 1;
        on[start + (r.x0 - left) as usize..=start + (r.x1 - left) as usize].fill(true);
    }
    let mut around = Groups::new(|i| !on[i], w, h, true);
    let (of, count) = around.numbered();
    let mut boxes = vec![(u32::MAX, 0, u32::MAX, 0); count];
    for (r, area) in around.runs.iter().zip(&of) {
        let b = &mut boxes[*area as usize];
        *b = (b.0.min(r.x0), b.1.max(r.x1), b.2.min(r.y), r.y);
    }
    let small = |area: u32| {
        let (x0, x1, y0, y1) = boxes[area as usize];
        area > 0 && (x1 - x0).max(y1 - y0) < most as u32
    };
    for (r, _) in around.runs.iter().zip(&of).filter(|(_, area)| small(**area)) {
        let start = r.y as usize * w;
        on[start + r.x0 as usize..=start + r.x1 as usize].fill(true);
    }
    Groups::new(|i| on[i], w, h, false).runs
}

/// How much of an area's far end, 0 to 100, is along straight and nearly level lines, like the edge of a panel.
fn far_edge(part: &[Run], up: bool, page: usize) -> usize {
    let (left, right) = (part.iter().map(|r| r.x0).min().unwrap_or(0), part.iter().map(|r| r.x1).max().unwrap_or(0));
    let mut end = vec![u32::MAX; (right + 1 - left) as usize];
    let mut set = |r: &Run| end[(r.x0 - left) as usize..=(r.x1 - left) as usize].fill(r.y);
    // The row that is furthest out comes last.
    if up {
        part.iter().rev().for_each(&mut set)
    } else {
        part.iter().for_each(&mut set)
    }
    let slack = (page / 400).max(2);
    let (mut from, mut level) = (0, 0);
    for x in 1..=end.len() {
        let on = |to: usize| (end[x].abs_diff(end[to]) as usize) <= slack + (x - to) / 8;
        if x < end.len() && on(x - 1) && on(from) {
            continue;
        }
        if (x - from) * 25 >= page {
            level += x - from;
        }
        from = x;
    }
    level * 100 / end.len()
}

/// Lets the gap run on from its pixels in `rim` into those it touches where `into` is true, `steps` pixels at most.
fn creep(gap: &mut [bool], into: impl Fn(usize) -> bool, w: usize, h: usize, steps: usize, mut rim: Vec<usize>) {
    for _ in 0..steps {
        let mut next = Vec::new();
        for i in rim {
            for j in beside(i, w, h) {
                if !gap[j] && into(j) {
                    gap[j] = true;
                    next.push(j);
                }
            }
        }
        rim = next;
    }
}

/// The white between the letters and lines of a text on the gap. It has room of its own, like the inside
/// of a bubble, but it's small and open to the gap all around, between one letter and the next.
fn pockets(gap: &mut [bool], white: &[bool], open: &[bool], lo: &[u8], w: usize, h: usize) {
    let mut areas = Groups::new(|i| open[i] && !gap[i], w, h, false);
    let (of, count) = areas.numbered();
    let mut size = vec![0u32; count];
    for (r, area) in areas.runs.iter().zip(&of) {
        size[*area as usize] += r.x1 - r.x0 + 1;
    }
    let most = (w * w / 25) as u32;
    let mut runs: Vec<(usize, usize, usize)> = Vec::new();
    let blank = (u32::MAX, 0, u32::MAX, 0);
    let mut boxes = vec![blank; count];
    let reach = |b: &mut (u32, u32, u32, u32), r: &Run| *b = (b.0.min(r.x0), b.1.max(r.x1), b.2.min(r.y), b.3.max(r.y));
    for (r, area) in areas.runs.iter().zip(&of) {
        if size[*area as usize] <= most {
            let start = r.y as usize * w;
            runs.push((start + r.x0 as usize, start + r.x1 as usize, *area as usize));
            reach(&mut boxes[*area as usize], r);
        }
    }
    drop((areas, of));
    if runs.is_empty() {
        return;
    }
    // What a single outline goes around is the inside of a bubble or a drawing. Letters stand side by side.
    let mut drawn = Groups::new(|i| lo[i] < 190, w, h, true);
    let (of, count) = drawn.numbered();
    let mut around = vec![blank; count];
    drawn.runs.iter().zip(&of).for_each(|(r, d)| reach(&mut around[*d as usize], r));
    drop((drawn, of));
    around.retain(|b| b.1 - b.0 > w as u32 / 50 && b.3 - b.2 > w as u32 / 50);
    let mut inside: Vec<Option<bool>> = vec![None; boxes.len()];
    // From the outside in, a line of text at a time.
    for _ in 0..16 {
        let mut touch = vec![0u32; boxes.len()];
        for &(a, b, area) in &runs {
            touch[area] += (a..=b).map(|i| beside(i, w, h).filter(|j| gap[*j]).count() as u32).sum::<u32>();
        }
        for (area, _) in touch.iter().enumerate().filter(|(_, t)| **t > 1) {
            let b = boxes[area];
            let tiny = size[area] < (w * w / 600) as u32;
            // What runs off the page was looked at as a gutter already: a bubble the page cuts through.
            if !tiny && (b.0 == 0 || b.1 as usize == w - 1 || b.2 == 0 || b.3 as usize == h - 1) {
                inside[area] = Some(true);
            }
            // The lines of a whole row of panels hang together and go around everything between them, so
            // for a tiny pocket only an outline of a bubble's size counts.
            let outline = |a: &&(u32, u32, u32, u32)| !tiny || (a.1 - a.0).max(a.3 - a.2) < w as u32 / 2;
            inside[area].get_or_insert_with(|| around.iter().filter(outline).any(|a| a.0 <= b.0 && a.1 >= b.1 && a.2 <= b.2 && a.3 >= b.3));
        }
        let joins = |area: usize| touch[area] > 1 && inside[area] == Some(false);
        let mut rim = Vec::new();
        runs.retain(|&(a, b, area)| {
            if joins(area) {
                gap[a..=b].fill(true);
                rim.extend(a..=b);
            }
            !joins(area)
        });
        if rim.is_empty() {
            return;
        }
        // Far enough to get through the next line of letters.
        creep(gap, |i| white[i] && !open[i], w, h, w / 40, rim);
    }
}

/// Pieces of a gutter that a bubble or a sound effect cuts off from the rest: narrow bands with straight
/// sides (one, or a few that meet), and in line with the gap on the far side of that bubble.
fn cut_off(gap: &mut [bool], lo: &[u8], level: u8, w: usize, h: usize, page: usize) {
    let mut left = Groups::new(|i| lo[i] >= level && !gap[i], w, h, false);
    let (of, count) = left.numbered();
    let mut boxes = vec![(u32::MAX, 0u32, u32::MAX, 0u32, 0u32); count];
    for (r, piece) in left.runs.iter().zip(&of) {
        let b = &mut boxes[*piece as usize];
        *b = (b.0.min(r.x0), b.1.max(r.x1), b.2.min(r.y), b.3.max(r.y), b.4 + r.x1 - r.x0 + 1);
    }
    let (thick, long) = (w / 12, (w / 12).max(24));
    let runs_on = runs_on(gap, lo, level, &left.runs, &of, count, w, h, page);
    let is_piece: Vec<bool> = boxes
        .iter()
        .zip(runs_on)
        .map(|(&(x0, x1, y0, y1, area), runs_on)| {
            if runs_on || in_line(gap, (x0 as usize, x1 as usize, y0 as usize, y1 as usize), area as usize, w, page) {
                return true;
            }
            let (bw, bh, area) = ((x1 + 1 - x0) as usize, (y1 + 1 - y0) as usize, area as usize);
            if bw.max(bh) < long || area < bw.max(bh) * 2 || area * 2 > (bw + bh) * thick * 3 {
                return false;
            }
            // What runs off the page was looked at as a gutter already.
            let off = x0 == 0 || x1 as usize == w - 1 || y0 == 0 || y1 as usize == h - 1;
            if off && area * 50 > bw.max(bh) * page {
                return false;
            }
            let free = |x: usize, y: usize| lo[y * w + x] >= level && !gap[y * w + x];
            let mut straight = 0;
            let mut aligned = false;
            for down in [true, false] {
                let (lines, across) = if down { (y0 as usize..=y1 as usize, (x0 as usize, x1 as usize)) } else { (x0 as usize..=x1 as usize, (y0 as usize, y1 as usize)) };
                // The bands being followed: first line, last line, and where both sides started and are now.
                let mut bands: Vec<(usize, usize, [usize; 2], [usize; 2], usize)> = Vec::new();
                let mut done = Vec::new();
                for line in lines {
                    let at = |k: usize| if down { free(k, line) } else { free(line, k) };
                    let mut k = across.0;
                    while k <= across.1 {
                        if !at(k) {
                            k += 1;
                            continue;
                        }
                        // Up to the other side; lettering in the band is stepped over.
                        let (from, mut end) = (k, k);
                        while k <= across.1 && k - end <= thick / 2 {
                            if at(k) {
                                end = k;
                            }
                            k += 1;
                        }
                        k = end + 1;
                        if k - from > thick {
                            continue;
                        }
                        let ends = [from, k - 1];
                        match bands.iter_mut().find(|b| b.1 + 1 == line && (0..2).all(|e| b.3[e].abs_diff(ends[e]) <= 1)) {
                            Some(b) => (b.1, b.3, b.4) = (line, ends, b.4 + k - from),
                            None => bands.push((line, line, ends, ends, k - from)),
                        }
                    }
                    bands.retain(|b| {
                        if b.1 < line && b.1 + 1 - b.0 >= long {
                            done.push(*b);
                        }
                        b.1 == line
                    });
                }
                done.extend(bands.into_iter().filter(|b| b.1 + 1 - b.0 >= long));
                for (first, last, was, is, size) in done {
                    let len = (last - first) as f64;
                    let slope = [0, 1].map(|e| (is[e] as f64 - was[e] as f64) / len);
                    // Both sides run the same way: a blade or a ray gets narrower.
                    let (one, other) = (was[1] + 1 - was[0], is[1] + 1 - is[0]);
                    if one.max(other) > one.min(other) * 2 || one.max(other) * 3 > (last - first) * 2 || slope[0].abs() > 0.4 {
                        continue;
                    }
                    straight += size;
                    let lean = (slope[0] + slope[1]) / 2.0;
                    for (line, mid, way) in [(first, was, -1.0), (last, is, 1.0)] {
                        let (mut white, mut seen) = (0, 0);
                        for step in 1..(w * 2 / 5) as i32 {
                            let along = line as f64 + way * f64::from(step);
                            let side = (mid[0] + mid[1]) as f64 / 2.0 + lean * way * f64::from(step);
                            let (px, py) = if down { (side, along) } else { (along, side) };
                            if px < 0.0 || py < 0.0 || px >= w as f64 || py >= h as f64 {
                                break;
                            }
                            let i = py as usize * w + px as usize;
                            if gap[i] {
                                // What lies between has to be a bubble or the like, not a picture or its frame. And
                                // the gap has to go on there as a gutter: any white stripe in a picture points
                                // at the margin of the page. Looked at a bit past the bubble, which is round.
                                let past = |at: f64, size: usize| (at + way * one.min(other) as f64 / 3.0).clamp(0.0, (size - 1) as f64) as usize;
                                let (x, y) = if down { (px as usize, past(py, h)) } else { (past(px, w), py as usize) };
                                let i = y * w + x;
                                let (step, room) = if down { (1, [x, w - 1 - x]) } else { (w, [y, h - 1 - y]) };
                                let most = 2 * one.max(other) + 6;
                                let back = (1..=room[0].min(most)).take_while(|k| gap[i - k * step]).count();
                                let on = (1..=room[1].min(most)).take_while(|k| gap[i + k * step]).count();
                                aligned |= seen == 0 || white * 10 >= seen * 6 && back + on < most && (back + on) * 2 >= one.min(other);
                                break;
                            }
                            let pale = lo[i] >= level;
                            // Counted from the bubble's outline on.
                            if seen > 0 || !pale {
                                seen += 1;
                                white += i32::from(pale);
                            }
                        }
                    }
                }
            }
            aligned && straight * 10 >= area * 6
        })
        .collect();
    for (r, piece) in left.runs.iter().zip(&of) {
        if is_piece[*piece as usize] {
            gap[r.y as usize * w + r.x0 as usize..=r.y as usize * w + r.x1 as usize].fill(true);
        }
    }
}

/// The pieces of white that a gutter runs on into, where it was too narrow to follow: straight sides, right
/// up against the gap, and a panel between them and any other gap. (The inside of a panel with a break in
/// its frame has just that frame in between.)
#[expect(clippy::too_many_arguments)]
fn runs_on(gap: &[bool], lo: &[u8], level: u8, runs: &[Run], of: &[u32], count: usize, w: usize, h: usize, page: usize) -> Vec<bool> {
    #[derive(Clone, Copy, Default)]
    struct Seen {
        touch: u32,
        /// The places looked at, and those with a gap across a line.
        ends: u32,
        near: u32,
    }
    let mut area = vec![0u32; count];
    runs.iter().zip(of).for_each(|(r, k)| area[*k as usize] += r.x1 + 1 - r.x0);
    // Few are large and straight enough, and looking around each run takes long.
    let fits: Vec<bool> = area.iter().map(|area| *area as usize * 800 > page * page).collect();
    let fits: Vec<bool> = walls(runs, of, &fits, w, page).iter().map(|walls| walls.straight() >= 80).collect();
    let mut seen = vec![Seen::default(); count];
    let reach = page / 60;
    for (r, k) in runs.iter().zip(of).filter(|(_, k)| fits[**k as usize]) {
        let s = &mut seen[*k as usize];
        let (y, x0, x1) = (r.y as usize, r.x0 as usize, r.x1 as usize);
        let mut look = |out: &mut dyn Iterator<Item = usize>| {
            s.ends += 1;
            let mut line = false;
            for i in out {
                if gap[i] {
                    (s.touch, s.near) = (s.touch + u32::from(!line), s.near + u32::from(line));
                    break;
                }
                line |= lo[i] < 190;
                if line && lo[i] >= level {
                    break;
                }
            }
        };
        look(&mut (x0.saturating_sub(reach)..x0).rev().map(|x| y * w + x));
        look(&mut (x1 + 1..(x1 + reach).min(w)).map(|x| y * w + x));
        for x in (x0.next_multiple_of(4)..=x1).step_by(4) {
            if y > 0 && lo[(y - 1) * w + x] < level {
                look(&mut (y.saturating_sub(reach)..y).rev().map(|y| y * w + x));
            }
            if y + 1 < h && lo[(y + 1) * w + x] < level {
                look(&mut (y + 1..(y + reach).min(h)).map(|y| y * w + x));
            }
        }
    }
    seen.iter().map(|s| s.touch > 0 && s.near * 12 < s.ends).collect()
}

/// Whether a piece of white is the same flat gutter as one elsewhere in these rows: between two bubbles, it
/// can be short. The gutter there has to begin and end where the piece does.
fn in_line(gap: &[bool], (x0, x1, y0, y1): (usize, usize, usize, usize), area: usize, w: usize, page: usize) -> bool {
    let (wide, high) = (x1 + 1 - x0, y1 + 1 - y0);
    if wide * 30 < page || high * 60 < page || high * 12 > page || area * 5 < wide * high * 3 {
        return false;
    }
    let slack = page / 120;
    let dark = |y: usize, x: usize| gap.get(y * w + x).copied().unwrap_or(false);
    // Dark from a bit inside its top to a bit inside its bottom, and not beyond.
    let same = (0..w).step_by(2).filter(|&x| y0 > slack && !dark(y0 - slack, x) && !dark(y1 + slack, x) && (y0 + slack..=y1 - slack).step_by(4).all(|y| dark(y, x))).count() * 2;
    same * 12 >= page
}

/// A pixel next to a gap, reached from it by going into the line: never lighter again, so the white
/// behind a bubble's outline isn't one.
struct Edge {
    at: u32,
    /// The edge it was reached from; itself when that was the gap.
    from: u32,
    /// The darkest value met from here on inwards: the line's own.
    line: u8,
    depth: u8,
}

/// The pixels along the gaps, nearest first.
fn rim_of(gap: &[bool], lo: &[u8], level: u8, w: usize, h: usize) -> Vec<Edge> {
    let mut edges: Vec<Edge> = Vec::new();
    let mut seen = vec![false; w * h];
    for i in by_gap(gap, w) {
        if lo[i] < level {
            seen[i] = true;
            edges.push(Edge { at: i as u32, from: edges.len() as u32, line: lo[i], depth: 1 });
        }
    }
    // Between the spikes of a brushed outline the white runs on further, close along the black.
    let deep = (w / 60).clamp(RIM as usize, 40) as u8;
    let hugged = |j: usize| [1, 2, w, 2 * w].iter().any(|d| lo.get(j + d).is_some_and(|v| *v < 110) || j >= *d && lo[j - d] < 110);
    let mut next = 0;
    while next < edges.len() {
        let Edge { at, depth, .. } = edges[next];
        if depth < deep {
            for j in beside(at as usize, w, h) {
                if !seen[j] && !gap[j] && lo[j] < level && lo[j] <= lo[at as usize].saturating_add(6) && (depth < RIM || hugged(j)) {
                    seen[j] = true;
                    edges.push(Edge { at: j as u32, from: next as u32, line: lo[j], depth: depth + 1 });
                }
            }
        }
        next += 1;
    }
    for e in &mut edges {
        // Nothing darker further in, as at the tip of a stroke: what's beside it will do.
        let (x, y) = (e.at as usize % w, e.at as usize / w);
        for ny in y.saturating_sub(1)..(y + 2).min(h) {
            e.line = lo[ny * w + x.saturating_sub(1)..ny * w + (x + 2).min(w)].iter().fold(e.line, |a, b| a.min(*b));
        }
    }
    for k in (0..edges.len()).rev() {
        let (from, line) = (edges[k].from as usize, edges[k].line);
        edges[from].line = edges[from].line.min(line);
    }
    edges
}

/// The pixels right beside a gap, from the top down.
fn by_gap(gap: &[bool], w: usize) -> Vec<usize> {
    let mut out = Vec::new();
    for (y, row) in gap.chunks_exact(w).enumerate() {
        let at = y * w;
        for (x, two) in row.windows(2).enumerate().filter(|(_, two)| two[0] != two[1]) {
            out.push(at + x + usize::from(two[0]));
        }
        if let Some(below) = gap.get(at + w..at + 2 * w) {
            for (x, (up, _)) in row.iter().zip(below).enumerate().filter(|(_, (up, down))| up != down) {
                out.push(if *up { at + w + x } else { at + x });
            }
        }
    }
    out.sort_unstable();
    out.dedup();
    out
}

/// Specks of page white the dark has gone around: they'd shine in it.
fn specks(gap: &mut [bool], turned: &[u8], lo: &[u8], level: u8, w: usize, h: usize) {
    let most = (w / 20).max(20);
    let pale = |gap: &[bool], i: usize| !gap[i] && turned[i] <= LOOSE && lo[i] >= level - 26;
    let mut speck: Vec<usize> = Vec::new();
    for start in by_gap(gap, w) {
        if !pale(gap, start) {
            continue;
        }
        speck.clear();
        speck.push(start);
        let mut next = 0;
        while next < speck.len() && speck.len() <= most {
            for j in beside(speck[next], w, h) {
                if pale(gap, j) && !speck.contains(&j) {
                    speck.push(j);
                }
            }
            next += 1;
        }
        if speck.len() <= most {
            speck.iter().for_each(|i| gap[*i] = true);
        }
    }
}

/// Where the white fades into something with no line in between, as in a glow around letters or a scene that
/// runs out into the page, it would end in a ragged step. There the page's white is taken out of the colours
/// instead, all of it at the gap and none where the fade has reached its darkest. Gives each pixel's share.
fn fade(gap: &[bool], rim: &[Edge], turned: &[u8], lo: &[u8], level: u8, w: usize, h: usize) -> Vec<(u32, f32)> {
    struct Step {
        at: u32,
        from: u32,
        depth: u16,
        /// How fast it has been getting darker, per pixel.
        fall: u8,
        /// The darkest it has been, and for how many steps it hardly changed.
        low: u8,
        flat: u8,
        /// There's a line right behind it.
        line: bool,
        /// The darkest value the fade gets to from here.
        end: u8,
        /// The edge of the gap the way here began at, also across bits of white.
        root: u32,
        /// How far past the fade it is, and how close to white the picture starts there, both from 0 to 1.
        over: f32,
        white: f32,
    }
    let deep = (w / 6).max(16) as u16;
    let mut steps: Vec<Step> = Vec::new();
    let mut seen = vec![false; w * h];
    for e in rim.iter().filter(|e| e.depth == 1) {
        let i = e.at as usize;
        if !gap[i] && turned[i] <= LOOSE && lo[i] >= level.saturating_sub(60) {
            seen[i] = true;
            steps.push(Step { at: e.at, root: e.at, from: steps.len() as u32, depth: 1, fall: (255 - lo[i]) / 2, low: lo[i], flat: 0, line: false, end: lo[i], over: 0.0, white: 1.0 });
        }
    }
    let (mut next, mut bits) = (0, Vec::new());
    while next < steps.len() {
        let Step { at, root, depth, fall, low, flat, .. } = steps[next];
        let v = lo[at as usize];
        if depth < deep {
            for j in beside(at as usize, w, h) {
                if seen[j] || gap[j] || turned[j] > LOOSE {
                    continue;
                }
                if lo[j] >= level {
                    if v >= level - 25 {
                        // Small bits of white in between, as in the middle of a glowing letter, are page too.
                        for i in bit_of_page(j, |j| !gap[j] && lo[j] >= level && turned[j] <= LOOSE, &mut seen, w, h) {
                            bits.push((i as u32, root));
                            for j in beside(i, w, h).filter(|j| lo[*j] < level && !gap[*j] && turned[*j] <= LOOSE) {
                                if !std::mem::replace(&mut seen[j], true) {
                                    steps.push(Step {
                                        at: j as u32,
                                        root,
                                        from: steps.len() as u32,
                                        depth: 1,
                                        fall: (255 - lo[j]) / 2,
                                        low: lo[j],
                                        flat: 0,
                                        line: false,
                                        end: lo[j],
                                        over: 0.0,
                                        white: 1.0,
                                    });
                                }
                            }
                        }
                    }
                    continue;
                }
                let drop = v.saturating_sub(lo[j]);
                // A sudden drop is a line, no longer the fade.
                let most = if flat > 2 { 6 } else { fall.saturating_mul(2).saturating_add(14) };
                if drop <= most && lo[j] <= low.saturating_add(6) {
                    seen[j] = true;
                    let flat = if flat > 2 || drop <= 2 { (flat + 1).min(3) } else { 0 };
                    steps.push(Step {
                        at: j as u32,
                        root,
                        from: next as u32,
                        depth: depth + 1,
                        fall: fall / 2 + drop.div_ceil(2),
                        low: low.min(lo[j]),
                        flat,
                        line: false,
                        end: lo[j],
                        over: 0.0,
                        white: 1.0,
                    });
                } else if drop > most {
                    steps[next].line = true;
                }
            }
        }
        next += 1;
    }
    // A picture can be pale where it meets the gap, and get darker from there on. That's no fade.
    let over = fades_out(&steps.iter().filter(|s| s.at == s.root).map(|s| s.at).collect::<Vec<_>>(), gap, lo, level, deep, w, h);
    for s in &mut steps {
        (s.over, s.white) = over(s.at as usize, s.root as usize);
    }
    for k in (0..steps.len()).rev() {
        let (from, end) = (steps[k].from as usize, steps[k].end);
        if steps[k].over < 1.0 || steps[k].white > 0.0 {
            steps[from].end = steps[from].end.min(end);
        }
    }
    // A line's own soft edge is over in a pixel or two, and is dealt with better one by one.
    let mut hard = vec![false; steps.len()];
    for k in 0..steps.len() {
        let from = steps[k].from as usize;
        // Every step gets to know where at the gap it came from.
        let root = if from == k { k } else { steps[from].from as usize };
        steps[k].from = root as u32;
        hard[root] |= steps[k].depth <= 3 && (steps[k].line || lo[steps[k].at as usize] < 160);
    }
    // Noise makes neighbours differ, which would show as streaks: decided and evened out over small squares.
    let cell = (w / 90).max(4);
    let (cw, ch) = (w.div_ceil(cell) + 1, h.div_ceil(cell) + 1);
    let cell_of = |s: &Step| s.at as usize / w / cell * cw + s.at as usize % w / cell;
    let mut soft = vec![(0u32, 0u32); cw * ch];
    for s in &steps {
        let c = &mut soft[cell_of(s)];
        *c = (c.0 + u32::from(!hard[s.from as usize]), c.1 + 1);
    }
    steps.retain(|s| {
        let c = cell_of(s);
        let (some, all) = beside(c, cw, ch).fold(soft[c], |a, j| (a.0 + soft[j].0, a.1 + soft[j].1));
        some * 3 > all && (s.over < 1.0 || s.white > 0.0)
    });
    drop((hard, soft));
    // Not the very darkest: a few that got into a line would tell for all.
    let mut lows = vec![[u8::MAX; 4]; cw * ch];
    let mut depths = vec![(0u32, 0u32); cw * ch];
    for s in &steps {
        let c = cell_of(s);
        depths[c] = (depths[c].0 + u32::from(s.depth), depths[c].1 + 1);
        let low = &mut lows[c];
        if s.end < low[3] {
            low[3] = s.end;
            low.sort_unstable();
        }
    }
    let mut ends: Vec<u8> = lows.into_iter().map(|low| low.into_iter().rev().find(|l| *l < u8::MAX).unwrap_or(u8::MAX)).collect();
    for _ in 0..8 {
        let before = ends.clone();
        for i in (0..cw * ch).filter(|i| before[*i] < u8::MAX) {
            let (sum, n) = beside(i, cw, ch).map(|j| before[j]).filter(|e| *e < u8::MAX).fold((0, 0), |(sum, n), e| (sum + u32::from(e), n + 1));
            if n > 2 && beside(i, cw, ch).all(|j| before[j].abs_diff(before[i]) >= 40) {
                ends[i] = (sum / n) as u8;
                continue;
            }
            let like = beside(i, cw, ch).map(|j| before[j]).filter(|e| *e < u8::MAX && e.abs_diff(before[i]) < 40);
            let (sum, n) = like.fold((u32::from(before[i]), 1), |(sum, n), e| (sum + u32::from(e), n + 1));
            ends[i] = (sum / n) as u8;
        }
    }
    // Where it ends and how deep it is there, between the middles of the squares.
    let around = |x: usize, y: usize| {
        let (fx, fy) = ((x as f32 + 0.5) / cell as f32 - 0.5, (y as f32 + 0.5) / cell as f32 - 0.5);
        let (cx, cy) = (fx.max(0.0) as usize, fy.max(0.0) as usize);
        let (tx, ty) = ((fx - cx as f32).max(0.0), (fy - cy as f32).max(0.0));
        let (mut sum, mut deep, mut all) = (0.0, 0.0, 0.0);
        for (dx, dy, part) in [(0, 0, (1.0 - tx) * (1.0 - ty)), (1, 0, tx * (1.0 - ty)), (0, 1, (1.0 - tx) * ty), (1, 1, tx * ty)] {
            let c = ((cy + dy) * cw + cx + dx).min(cw * ch - 1);
            let end = ends[c];
            if end < u8::MAX {
                sum += f32::from(end) * part;
                deep += depths[c].0 as f32 / depths[c].1 as f32 * part;
                all += part;
            }
        }
        if all > 0.0 { (sum / all, deep / all) } else { (255.0, 0.0) }
    };
    // The edge of what is no fade is left to the lines.
    steps.retain(|s| s.over < 1.0 || s.depth > RIM.into() && s.white > 0.0 || s.white >= 1.0);
    // In something pale all over there's hardly a fade to go by: the dark thins out with the distance, far
    // enough to look soft, not so far that it eats a pale sky.
    let soft = (w / 16).max(8) as f32;
    let shares = steps.iter().map(|s| {
        let i = s.at as usize;
        let (x, y) = (i % w, i / w);
        let (end, depth) = around(x, y);
        let mut v = f32::from(lo[i]);
        if end > 140.0 {
            // So little between the two that the noise would show: an average then.
            let near = (y.saturating_sub(6)..(y + 7).min(h)).step_by(3).flat_map(|ny| (x.saturating_sub(6)..(x + 7).min(w)).step_by(3).map(move |nx| ny * w + nx));
            let (sum, n) = near.map(|j| lo[j]).filter(|l| l.abs_diff(lo[i]) < 24).fold((v, 1.0), |(sum, n), l| (sum + f32::from(l), n + 1.0));
            v = sum / n;
        }
        let share = ((v - end - 6.0) / (f32::from(level) - end - 7.0).max(1.0)).clamp(0.0, 1.0);
        let pale = ((end - 150.0) / 60.0).clamp(0.0, 1.0) * v / 255.0 * (1.0 - depth / soft).max(0.0);
        (s.at, (share * (1.0 - s.over)).max(pale * s.white))
    });
    shares.chain(bits.iter().map(|b| (b.0, 1.0 - over(b.0 as usize, b.1 as usize).0))).collect()
}

/// Where the page's white runs out into a picture, and how far: it starts out close to white, and goes on
/// until the picture as a whole gets no darker. `starts` are the edges of the gap where it may begin. Gives for
/// a pixel and the one it began at how far past that it is, and how close to white the picture starts there,
/// both from 0 to 1.
fn fades_out(starts: &[u32], gap: &[bool], lo: &[u8], level: u8, deep: u16, w: usize, h: usize) -> impl Fn(usize, usize) -> (f32, f32) + use<> {
    // By large squares along the gap, and by how deep into the picture, in steps of four pixels.
    let cell = (w / 24).max(16);
    let (cw, ch) = (w.div_ceil(cell), h.div_ceil(cell));
    let depths = deep as usize / 4 + 1;
    let mut depth_at = vec![u8::MAX; if starts.is_empty() { 0 } else { w * h }];
    let mut sums = vec![(0u32, 0u32); cw * ch * depths];
    let mut rim: Vec<(u32, u32)> = starts.iter().map(|i| (*i, (*i as usize / w / cell * cw + *i as usize % w / cell) as u32)).collect();
    starts.iter().for_each(|i| depth_at[*i as usize] = 0);
    for depth in 0..deep as usize {
        let mut next = Vec::with_capacity(rim.len());
        for (i, c) in rim {
            // The very first is half gap, half picture.
            if depth > 0 {
                let sum = &mut sums[c as usize * depths + (depth - 1) / 4];
                *sum = (sum.0 + u32::from(lo[i as usize]), sum.1 + 1);
            }
            for j in beside(i as usize, w, h) {
                // Not across a line.
                if !gap[j] && depth_at[j] == u8::MAX && lo[j].saturating_add(40) > lo[i as usize] {
                    depth_at[j] = ((depth + 1) / 4) as u8;
                    next.push((j as u32, c));
                }
            }
        }
        rim = next;
    }
    // Where it ends, in those steps, and whether it starts close to white.
    let page = f32::from(level);
    let ends: Vec<Option<(f32, f32)>> = (0..cw * ch)
        .map(|c| {
            let (x, y) = (c % cw, c / cw);
            if sums[c * depths].1 == 0 {
                return None;
            }
            let near = |d: usize| {
                (y.saturating_sub(1)..(y + 2).min(ch))
                    .flat_map(|ny| (x.saturating_sub(1)..(x + 2).min(cw)).map(move |nx| ny * cw + nx))
                    .fold((0, 0), |a, c| (a.0 + sums[c * depths + d].0, a.1 + sums[c * depths + d].1))
            };
            let mean: Vec<f32> = (0..depths).map(near).take_while(|s| s.1 > 0).map(|s| s.0 as f32 / s.1 as f32).collect();
            let first = mean[0];
            let least = mean.iter().fold(first, |a, b| a.min(*b));
            let white = f32::from(u8::from(page - first < 16.0));
            // The edge of a pale picture is a step, steeper than what comes after it. A narrow glow has a line there.
            if near(1).1 * 2 < near(0).1 {
                return Some((depths as f32, white));
            }
            if page - first > 8.0 + 1.2 * (first - mean.get(1).unwrap_or(&first)).max(0.0) {
                return Some((0.0, white));
            }
            let done = (0..mean.len()).find(|d| {
                let beyond = &mean[*d..(d + 6 + depths / 3).min(mean.len())];
                mean[*d] - beyond.iter().sum::<f32>() / beyond.len() as f32 <= (page - least) * 0.08
            });
            let done = done.unwrap_or(depths);
            Some((if done + 2 >= mean.len() { depths } else { done + 1 } as f32, white))
        })
        .collect();
    move |i: usize, root: usize| {
        let (fx, fy) = (((root % w) as f32 + 0.5) / cell as f32 - 0.5, ((root / w) as f32 + 0.5) / cell as f32 - 0.5);
        let (cx, cy) = (fx.max(0.0) as i32, fy.max(0.0) as i32);
        // What the squares around say, the closer the more.
        let (mut end, mut white, mut all) = (0.0, 0.0, 0.0);
        for (x, y) in (cy - 1..cy + 3).flat_map(|y| (cx - 1..cx + 3).map(move |x| (x, y))) {
            let part = (2.0 - (fx - x as f32).abs()).max(0.0) * (2.0 - (fy - y as f32).abs()).max(0.0);
            if x >= 0 && y >= 0 && (x as usize) < cw && (y as usize) < ch {
                if let Some((e, l)) = ends[y as usize * cw + x as usize] {
                    (end, white, all) = (end + e * part, white + l * part, all + part);
                }
            }
        }
        if all == 0.0 {
            return (1.0, 0.0);
        }
        let end = end / all;
        (if depth_at[i] == u8::MAX || end < 0.5 { 1.0 } else { ((f32::from(depth_at[i]) - end) / (end * 0.25 + 1.0)).clamp(0.0, 1.0) }, white / all)
    }
}

/// The patch of white `start` is in, if it's small and more than an outline. What it looked at is `seen`.
fn bit_of_page(start: usize, page: impl Fn(usize) -> bool, seen: &mut [bool], w: usize, h: usize) -> Vec<usize> {
    let most = w * w / 300;
    let mut bit = vec![start];
    seen[start] = true;
    let (mut next, mut wide) = (0, false);
    while next < bit.len() {
        let i = bit[next];
        wide |= [2, 2 * w].iter().all(|d| i >= *d && i + d < w * h && page(i - d) && page(i + d));
        for j in beside(i, w, h) {
            if page(j) && !seen[j] {
                seen[j] = true;
                bit.push(j);
            }
        }
        next += 1;
        if bit.len() > most {
            return Vec::new();
        }
    }
    if wide { bit } else { Vec::new() }
}

/// Lettering drawn straight on the gaps: small dark marks, and big black sound effects. Not panels,
/// bubbles or colourful bits. Letters in a colour that shows on the dark keep it, but the page white
/// inside them ("a", "o") becomes part of the gap. See `LOOSE`, `KEPT` and `TURNED` for what it gives.
fn lettering(img: &RgbImage, gap: &mut [bool], rim: &[Edge], lo: &[u8], level: u8, w: usize, h: usize) -> Vec<u8> {
    // The pale noise around letters isn't part of them: it would tie words together, or to the art.
    let pale = level - 26;
    let mut out = vec![0u8; w * h];
    for e in rim {
        if lo[e.at as usize] >= pale {
            out[e.at as usize] = LOOSE;
        }
    }
    let mut marks = Groups::new(|i| !gap[i] && out[i] != LOOSE, w, h, true);
    let (of, count) = marks.numbered();
    #[derive(Clone, Copy)]
    struct Mark {
        x0: u32,
        x1: u32,
        y0: u32,
        y1: u32,
        area: u32,
        runs: u32,
        dark: u32,
        light: u32,
        colour: u32,
        /// Its darkest value.
        least: u8,
        /// The inked pixels: how many, their colours added up, and how many are close to the average.
        ink: u32,
        sum: [u32; 3],
        close: u32,
    }
    let blank = Mark { x0: u32::MAX, x1: 0, y0: u32::MAX, y1: 0, area: 0, runs: 0, dark: 0, light: 0, colour: 0, least: 255, ink: 0, sum: [0; 3], close: 0 };
    let mut seen = vec![blank; count];
    let wide = w as u32;
    for (r, mark) in marks.runs.iter().zip(&of) {
        let m = &mut seen[*mark as usize];
        m.x0 = m.x0.min(r.x0);
        m.x1 = m.x1.max(r.x1);
        m.y0 = m.y0.min(r.y);
        m.y1 = m.y1.max(r.y);
        m.area += r.x1 - r.x0 + 1;
        m.runs += 1;
    }
    // Only marks that could be lettering by their size are looked at closer; the rest is panels.
    let fits = |m: &Mark| m.x0 > 0 && m.y0 > 0 && (m.x1 as usize) < w - 1 && (m.y1 as usize) < h - 1 && (m.x1 - m.x0 + 1) * 10 <= wide * 7 && (m.y1 - m.y0 + 1) * 5 <= wide * 2;
    for (r, mark) in marks.runs.iter().zip(&of) {
        let m = &mut seen[*mark as usize];
        if !fits(m) {
            continue;
        }
        for x in r.x0..=r.x1 {
            let p = img.get_pixel(x, r.y).0;
            let (low, high) = (darkest(p), p[0].max(p[1]).max(p[2]));
            m.least = m.least.min(low);
            m.dark += u32::from(high < 90);
            m.light += u32::from(low > 200);
            m.colour += u32::from(high - low > 40);
        }
    }
    // The full ink, not the soft edges.
    let inked = |least: u8, p: [u8; 3]| darkest(p) <= least + (255 - least) / 4;
    for (r, mark) in marks.runs.iter().zip(&of) {
        let m = &mut seen[*mark as usize];
        // Black letters needn't be asked for their colour.
        let least = m.least;
        if least < 180 && (m.colour * 8 > m.area || m.dark * 4 < m.area) {
            for p in (r.x0..=r.x1).map(|x| img.get_pixel(x, r.y).0).filter(|p| inked(least, *p)) {
                m.ink += 1;
                (0..3).for_each(|c| m.sum[c] += u32::from(p[c]));
            }
        }
    }
    for (r, mark) in marks.runs.iter().zip(&of) {
        let m = &mut seen[*mark as usize];
        let least = m.least;
        if m.ink > 0 {
            for p in (r.x0..=r.x1).map(|x| img.get_pixel(x, r.y).0).filter(|p| inked(least, *p)) {
                m.close += u32::from((0..3).all(|c| (m.sum[c] / m.ink).abs_diff(u32::from(p[c])) < 45));
            }
        }
    }

    #[derive(Clone, Copy, PartialEq)]
    enum Is {
        Other,
        /// Its neighbours tell: a letter with a lot of white in it, like a big thin "O", or a small bubble.
        Hollow,
        Speck,
        Turn,
        Keep,
    }
    let speck = (wide / 60).max(6);
    let mut kind: Vec<Is> = seen
        .iter()
        .map(|m| {
            if !fits(m) {
                return Is::Other;
            }
            let (bw, bh) = (m.x1 - m.x0 + 1, m.y1 - m.y0 + 1);
            // Specks a JPEG leaves around letters and lines: nothing in them is really drawn.
            if m.least >= pale - 10 && bw <= speck && bh <= speck {
                return Is::Speck;
            }
            let small = bw * 8 <= wide && bh * 8 <= wide;
            let strokes = m.area < m.runs * bh.min(bw).max(4) / 2;
            if m.colour * 8 <= m.area {
                // Small print is often thin and grey, with hardly a dark pixel, so any small mark counts.
                // More white inside than an "O" has: a small bubble.
                if small {
                    return if m.light * 20 < m.area * 13 || bw.max(bh) <= speck { Is::Turn } else { Is::Hollow };
                }
                // Letters that touch, and sound effects: strokes with hardly any white in them.
                let word = bh * 10 <= wide && strokes && m.light * 3 < m.area && m.dark * 3 > m.area;
                let effect = strokes && m.light * 6 < m.area && m.dark * 10 > m.area * 6 && u64::from(m.area) * 5 < u64::from(bw) * u64::from(bh) * 3;
                if word || effect {
                    return Is::Turn;
                }
                // Fat letters that touch: a word when there are letters next to it.
                if bh * 8 <= wide && m.light * 3 < m.area && m.dark * 3 > m.area {
                    return Is::Hollow;
                }
            }
            // Coloured letters: not mostly white (a bubble), and one colour all over (a small drawing isn't).
            let mean = m.sum.map(|s| s as f32 / m.ink.max(1) as f32);
            let hue = mean[0].max(mean[1]).max(mean[2]) - mean[0].min(mean[1]).min(mean[2]);
            // A pale letter with a dark outline isn't in its darkest colour.
            let solid = m.ink * 3 >= m.area.saturating_sub(m.light) || bh <= speck * 2;
            if m.ink > 0 && solid && m.close * 10 >= m.ink * 8 && (small || strokes && hue > 60.0) {
                let dim = glow(mean) < 0.12;
                if m.light * 20 < m.area * 11 || bw.max(bh) <= speck {
                    return if dim { Is::Turn } else { Is::Keep };
                }
                return if small && dim { Is::Hollow } else { Is::Other };
            }
            Is::Other
        })
        .collect();

    // Letters of a line belong together: they come out equally strong, and a hollow one is a letter too
    // when its neighbours are.
    let mut line: Vec<u32> = (0..count as u32).collect();
    let mut order: Vec<u32> = (0..count as u32).filter(|&k| matches!(kind[k as usize], Is::Turn | Is::Hollow) && (seen[k as usize].y1 - seen[k as usize].y0) * 8 <= wide).collect();
    order.sort_unstable_by_key(|&k| seen[k as usize].y0);
    // A gap full of dots is no text, and would take long.
    if order.len() < 8000 {
        for (n, &a) in order.iter().enumerate() {
            let ma = seen[a as usize];
            for &b in &order[n + 1..] {
                let mb = seen[b as usize];
                if mb.y0 > ma.y1 {
                    break;
                }
                let (ha, hb) = (ma.y1 - ma.y0 + 1, mb.y1 - mb.y0 + 1);
                let apart = ma.x0.max(mb.x0).saturating_sub(ma.x1.min(mb.x1));
                if apart > ha.max(hb) {
                    continue;
                }
                let hollow = [a, b].map(|k| kind[k as usize] == Is::Hollow);
                if hollow == [false, false] {
                    unite(&mut line, a, b);
                } else if hollow[0] != hollow[1] && ma.y1.min(mb.y1) + 1 - mb.y0 >= ha.min(hb) / 2 && ha * 3 <= hb * 5 && hb * 3 <= ha * 5 && apart * 2 <= ha.max(hb) {
                    let k = if hollow[0] { a } else { b };
                    // Words inside a small bubble are its own part, not neighbours, so this is a line of text.
                    kind[k as usize] = Is::Turn;
                    unite(&mut line, a, b);
                }
            }
        }
    }
    // White letters with a dark outline: white inside nearly all of them, not only where an "o" has its hole.
    // They read best as they are.
    let mut lines = vec![[0u32; 4]; count];
    for k in (0..count).filter(|&k| kind[k] == Is::Turn && seen[k].x1 - seen[k].x0 + seen[k].y1 - seen[k].y0 > speck) {
        let (l, m) = (&mut lines[root_of(&mut line, k as u32) as usize], &seen[k]);
        let add = [1, u32::from(m.light * 4 > m.area), m.light, m.area];
        l.iter_mut().zip(add).for_each(|(l, a)| *l += a);
    }
    for k in 0..count {
        let [letters, filled, light, area] = lines[root_of(&mut line, k as u32) as usize];
        if kind[k] == Is::Turn && letters > 3 && filled * 4 >= letters * 3 && light * 10 > area * 3 {
            kind[k] = Is::Other;
        }
    }
    let mut least = vec![255u8; count];
    for k in 0..count {
        if kind[k] == Is::Turn {
            let l = root_of(&mut line, k as u32) as usize;
            least[l] = least[l].min(seen[k].least);
        }
    }
    // Thin or grey print never gets to full black: help it along, or it's hard to read on the dark.
    let gain: Vec<u8> = (0..count)
        .map(|k| {
            let peak = f32::from(255 - least[root_of(&mut line, k as u32) as usize]).max(1.0);
            (100.0 * (200.0 / peak).clamp(1.0, 1.5)) as u8
        })
        .collect();

    for (r, mark) in marks.runs.iter().zip(&of) {
        let span = r.y as usize * w + r.x0 as usize..=r.y as usize * w + r.x1 as usize;
        match kind[*mark as usize] {
            Is::Turn => out[span].fill(gain[*mark as usize]),
            Is::Speck => gap[span].fill(true),
            Is::Keep => {
                let ink = KEPT + seen[*mark as usize].least.div_ceil(4);
                for j in span {
                    gap[j] |= lo[j] >= level;
                    out[j] = ink;
                }
            }
            _ => {}
        }
    }
    // The pale noise goes with what it leads to.
    for k in (0..rim.len()).rev() {
        let e = &rim[k];
        let (at, from, line) = (e.at as usize, rim[e.from as usize].at as usize, e.line);
        if out[from] == LOOSE && out[at] > LOOSE {
            out[from] = out[at];
        }
        if out[at] == LOOSE {
            let (x, y) = (at % w, at / w);
            let next_to = (y.saturating_sub(1)..(y + 2).min(h)).flat_map(|ny| ny * w + x.saturating_sub(1)..ny * w + (x + 2).min(w)).map(|j| out[j]).max();
            out[at] = next_to.filter(|n| *n > LOOSE).unwrap_or(0);
        }
        if out[at] == 0 && lo[at] >= pale {
            // It leads nowhere and is on its own.
            if line >= pale && beside(at, w, h).all(|j| gap[j] || out[j] == LOOSE || lo[j] >= level) {
                gap[at] = true;
            }
        }
    }
    out
}

/// A piece of the page where the white stays, in the shape of what is drawn there.
struct Patch {
    x: usize,
    y: usize,
    w: usize,
    /// How much of each pixel it covers, 0 to 255, row by row.
    cover: Vec<u8>,
}

impl Patch {
    /// Calls `each` with every pixel in it and how much of that pixel is covered.
    fn pixels(&self, w: usize, mut each: impl FnMut(usize, u8)) {
        for (row, covers) in self.cover.chunks_exact(self.w).enumerate() {
            for (x, cover) in covers.iter().enumerate().filter(|(_, c)| **c > 0) {
                each((self.y + row) * w + self.x + x, *cover);
            }
        }
    }

    /// What is drawn in it stays as it was.
    fn leave(&self, gap: &[bool], turned: &mut [u8], w: usize) {
        self.pixels(w, |i, cover| {
            if !gap[i] && cover > 100 {
                turned[i] = LEFT;
            }
        });
    }
}

/// How finely `distances` counts: steps in a pixel.
const FINE: f32 = 8.0;

/// How far each pixel is from the nearest one in `mask`, in steps of 1/`FINE` pixel. Beyond `reach` it's
/// `u8::MAX`: only what is close matters, and that keeps it small and fast.
fn distances(mask: &[bool], w: usize, reach: usize) -> Vec<u8> {
    let reach = reach.min(30);
    let h = mask.len() / w;
    // Up and down first.
    let mut down = vec![u8::MAX; w * h];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            down[i] = if mask[i] {
                0
            } else if y > 0 {
                down[i - w].saturating_add(1)
            } else {
                u8::MAX
            };
        }
    }
    for i in (0..w * h.saturating_sub(1)).rev() {
        down[i] = down[i].min(down[i + w].saturating_add(1));
    }
    // Then sideways, the squares added up.
    let root: Vec<u8> = (0..=reach * reach).map(|d| ((d as f32).sqrt() * FINE) as u8).collect();
    let mut far = vec![u16::MAX; w];
    for row in down.chunks_exact_mut(w) {
        if row.iter().all(|d| *d as usize > reach) {
            row.fill(u8::MAX);
            continue;
        }
        let up: Vec<u16> = row.iter().map(|d| u16::from(*d) * u16::from(*d)).collect();
        far.copy_from_slice(&up);
        for dx in 1..=reach.min(w - 1) {
            let add = (dx * dx) as u16;
            far[dx..].iter_mut().zip(&up).for_each(|(f, u)| *f = (*f).min(u.saturating_add(add)));
            far.iter_mut().zip(&up[dx..]).for_each(|(f, u)| *f = (*f).min(u.saturating_add(add)));
        }
        row.iter_mut().zip(&far).for_each(|(d, f)| *d = root.get(*f as usize).copied().unwrap_or(u8::MAX));
    }
    down
}

/// The part of the page an outline is worked out in.
#[derive(Clone, Copy)]
struct Window {
    x: usize,
    y: usize,
    w: usize,
    h: usize,
}

impl Window {
    /// Around a box (left, right, top, bottom), with room on every side.
    fn around(b: Bounds, room: usize, w: usize, h: usize) -> Self {
        let (x, y) = ((b.0 as usize).saturating_sub(room), (b.2 as usize).saturating_sub(room));
        Self { x, y, w: (b.1 as usize + room + 1).min(w) - x, h: (b.3 as usize + room + 1).min(h) - y }
    }

    /// The page's pixels in it, row by row.
    fn pixels(self, w: usize) -> impl Iterator<Item = usize> {
        (self.y..self.y + self.h).flat_map(move |y| y * w + self.x..y * w + self.x + self.w)
    }

    /// Which of its pixels one of the page's is.
    fn find(self, p: usize, w: usize) -> Option<usize> {
        let (x, y) = ((p % w).checked_sub(self.x)?, (p / w).checked_sub(self.y)?);
        (x < self.w && y < self.h).then_some(y * self.w + x)
    }
}

/// Left, right, top and bottom, all included.
type Bounds = (u32, u32, u32, u32);

/// Around nothing yet.
const NOWHERE: Bounds = (u32::MAX, 0, u32::MAX, 0);

/// The box made larger to hold a run too.
fn around_run(b: Bounds, r: &Run) -> Bounds {
    (b.0.min(r.x0), b.1.max(r.x1), b.2.min(r.y), b.3.max(r.y))
}

/// How the dark goes around what is drawn, as if it were painted with a round brush: into every bend the
/// brush fits in, not between strokes closer than that.
#[derive(Clone, Copy)]
struct Brush {
    size: usize,
    /// How far from the ink it stays.
    margin: f32,
}

impl Brush {
    /// Where the middle of the brush can be: on free pixels, away from the ink.
    fn places(self, ink: &[bool], free: impl Fn(usize) -> bool, w: usize) -> Vec<bool> {
        let mut spots = distances(ink, w, self.size);
        spots.iter_mut().enumerate().for_each(|(i, d)| *d = u8::from(*d == u8::MAX && free(i)));
        spots.into_iter().map(|d| d == 1).collect()
    }

    /// What it leaves unpainted from those places, with a soft edge. The margin is only kept where `spare`.
    fn leaves(self, places: &[bool], spare: impl Fn(usize) -> bool, w: usize) -> Vec<u8> {
        let mut cover = distances(places, w, self.size + 3);
        for (i, d) in cover.iter_mut().enumerate().filter(|(_, d)| **d < u8::MAX) {
            // Elsewhere a dent of a pixel or two in a line isn't worth a white dash.
            let edge = self.size as f32 + if spare(i) { 0.5 - self.margin } else { 2.0 };
            *d = ((f32::from(*d) / FINE - edge + 0.5).clamp(0.0, 1.0) * 255.0) as u8;
        }
        cover
    }
}

/// What is too thick to be lettering or a stroke, panels above all. On a quarter of the size, that's enough.
fn thick_art(gap: &[bool], w: usize, h: usize) -> Vec<bool> {
    let (qw, qh) = (w.div_ceil(4), h.div_ceil(4));
    let mut art = vec![false; qw * qh];
    for (y, row) in gap.chunks_exact(w).enumerate() {
        for (a, four) in art[y / 4 * qw..].iter_mut().zip(row.chunks(4)) {
            *a |= four.contains(&false);
        }
    }
    let half = (w / 56).max(2);
    spread(&spread(&art, qw, qh, half, true), qw, qh, half + 1, false)
}

/// Darker than this is a stroke, down to the thin end of a ray.
const STROKE: u8 = 205;

/// Where strokes lie side by side with the gap's white between them, by squares of `cell` pixels.
fn combed(gap: &[bool], lo: &[u8], cell: usize, near: usize, w: usize, h: usize) -> Vec<bool> {
    let (cw, ch) = (w.div_ceil(cell), h.div_ceil(cell));
    // Only near a gap: the lines of the pictures don't matter.
    let mut near_gap = vec![false; cw * ch];
    for y in (0..h).step_by(3) {
        for (x, to) in near_gap[y / cell * cw..(y / cell + 1) * cw].iter_mut().enumerate() {
            *to = *to || gap[y * w + x * cell..y * w + ((x + 1) * cell).min(w)].contains(&true);
        }
    }
    let near_gap = spread(&near_gap, cw, ch, 1, false);
    let mut white = vec![0u32; cw * ch];
    // A line of pixels: where the last white began, and how wide the white before it was when both sides of
    // the stroke between them count.
    #[derive(Clone, Copy, Default)]
    struct Comb {
        /// Since the last change between stroke and white.
        run: u32,
        stroke: bool,
        /// The gap is in this white.
        gap: bool,
        /// The white before the stroke we're in or just left; 0 when it was too wide.
        before: u32,
    }
    let near = near as u32;
    let step = |c: &mut Comb, i: usize, back: usize| -> u32 {
        let stroke = lo[i] < 180;
        let was = c.gap;
        c.gap = gap[i] || was && stroke == c.stroke;
        if stroke == c.stroke {
            c.run += 1;
            return 0;
        }
        let run = std::mem::replace(&mut c.run, 1);
        c.stroke = stroke;
        if stroke {
            // White ends here. Two in a row with a thin stroke between them make a comb.
            let here = if run <= near && was { run } else { 0 };
            let found = if c.before > 0 && here > 0 { here + c.before } else { 0 };
            // A soft streak is no stroke.
            c.before = if i >= back && lo[i - back] >= lo[i].saturating_add(25) { here } else { 0 };
            found
        } else {
            if run > near / 2 {
                c.before = 0;
            }
            0
        }
    };
    for y in (0..h).step_by(2) {
        let mut c = Comb::default();
        for cx in 0..cw {
            if !near_gap[y / cell * cw + cx] {
                c = Comb::default();
                continue;
            }
            for x in cx * cell..((cx + 1) * cell).min(w) {
                white[y / cell * cw + cx] += step(&mut c, y * w + x, 1);
            }
        }
    }
    let mut combs = vec![Comb::default(); w];
    for y in 0..h {
        for cx in 0..cw {
            let at = y / cell * cw + cx;
            for x in (cx * cell..((cx + 1) * cell).min(w)).step_by(2) {
                if near_gap[at] {
                    white[at] += step(&mut combs[x], y * w + x, w);
                } else {
                    combs[x] = Comb::default();
                }
            }
        }
    }
    let mut out: Vec<bool> = white.iter().map(|v| *v as usize * 6 > cell * cell).collect();
    // Along an outline the strokes get closer and wider apart: next to those, fewer will do.
    let rim = (0..cw * ch).filter(|c| out[*c]).collect();
    creep(&mut out, |c| white[c] as usize * 11 > cell * cell, cw, ch, cw, rim);
    out
}

/// Bubbles with an outline of rays or spikes, and other art that ends in strokes on the gap. Dark that runs
/// in between them comes out as torn specks, so it ends at their tips and the white between them stays.
fn bursts(gap: &[bool], thick: &[bool], lo: &[u8], w: usize, h: usize) -> Vec<Patch> {
    let brush = Brush { size: (w / 100).clamp(6, 27), margin: 1.7 };
    let cell = (w / 50).max(8);
    let (cw, ch) = (w.div_ceil(cell), h.div_ceil(cell));
    let combed = {
        // Between rays that nearly touch, the blur shuts the white off. The gap leads there all the same.
        let mut reach = gap.to_vec();
        let pale = |i: usize| lo[i] >= 130;
        let rim: Vec<usize> = by_gap(gap, w).into_iter().filter(|i| pale(*i)).collect();
        rim.iter().for_each(|i| reach[*i] = true);
        creep(&mut reach, pale, w, h, (w / 40).saturating_sub(1), rim);
        combed(&reach, lo, cell, w / 40, w, h)
    };
    // Gaps of a square or two don't end an outline.
    let grown = spread(&combed, cw, ch, 1, false);
    let mut areas = Groups::new(|i| grown[i], cw, ch, true);
    let (of, count) = areas.numbered();
    let mut found: Vec<(Bounds, u32)> = vec![(NOWHERE, 0); count];
    for (r, area) in areas.runs.iter().zip(&of) {
        let (b, cells) = &mut found[*area as usize];
        *b = around_run(*b, r);
        *cells += (r.x0..=r.x1).filter(|x| combed[r.y as usize * cw + *x as usize]).count() as u32;
    }
    let mut out = Vec::new();
    for (area, (b, cells)) in found.into_iter().enumerate() {
        if cells < 6 || (b.1 - b.0).max(b.3 - b.2) < 7 {
            continue;
        }
        // Its squares, with room for the brush around them.
        let grid = Window::around(b, 2, cw, ch);
        let mut mine = vec![false; grid.w * grid.h];
        for (r, _) in areas.runs.iter().zip(&of).filter(|(_, a)| **a as usize == area) {
            let at = (r.y as usize - grid.y) * grid.w;
            mine[at + r.x0 as usize - grid.x..=at + r.x1 as usize - grid.x].fill(true);
        }
        let win = Window { x: grid.x * cell, y: grid.y * cell, w: (grid.w * cell).min(w - grid.x * cell), h: (grid.h * cell).min(h - grid.y * cell) };
        let square = |i: usize| i / win.w / cell * grid.w + i % win.w / cell;
        let at = |i: usize| (win.y + i / win.w) * w + win.x + i % win.w;
        let solid = |p: usize| !gap[p] && thick[p / w / 4 * w.div_ceil(4) + p % w / 4];
        let mut ink: Vec<bool> = win.pixels(w).map(|p| lo[p] < STROKE).collect();
        let mut places = brush.places(&ink, |i| gap[at(i)], win.w);
        margins(&mut places, |i| gap[at(i)], win, w, 4 * brush.size);
        let mut words = Vec::new();
        let mut within = enclosed(&places, |i| mine[square(i)], win.w, brush.size);
        if !within.iter().any(|(_, big)| *big) {
            // Lettering on the gap and dots look much the same, but hang on nothing.
            let marks = free_marks(&ink, |i| mine[square(i)], |i| solid(at(i)), win.w, w / 16, brush.size);
            let (mut free, mut all) = (0u32, 0u32);
            for i in (0..ink.len()).filter(|i| ink[*i] && mine[square(*i)] && !solid(at(*i))) {
                all += 1;
                free += u32::from(marks[i]);
            }
            if free * 2 > all {
                continue;
            }
            // Words next to it are no part of it, but loose ends of its strokes are.
            words = drop_words(&mut ink, |i| marks[i], win.w);
            if words.contains(&true) {
                places = brush.places(&ink, |i| gap[at(i)], win.w);
                margins(&mut places, |i| gap[at(i)], win, w, 4 * brush.size);
                within = enclosed(&places, |i| mine[square(i)], win.w, brush.size);
            }
        }
        let mut close = mine.clone();
        let mut room = vec![false; places.len()];
        for (r, _) in &within {
            for i in r.y as usize * win.w + r.x0 as usize..=r.y as usize * win.w + r.x1 as usize {
                (places[i], room[i], close[square(i)]) = (false, true, true);
            }
        }
        // A panel's edge needs no white around it, only what sticks out of it.
        let strokes: Vec<bool> = ink.iter().enumerate().map(|(i, ink)| *ink && !solid(at(i))).collect();
        let by_stroke = distances(&strokes, win.w, 4);
        let mut cover = brush.leaves(&places, |i| by_stroke[i] < u8::MAX, win.w);
        // Nor does the white run over from the strokes to a panel close by.
        let mut own = ink.clone();
        off_panels(&mut own, |i| gap[at(i)], win.w, w / 6, brush.size);
        if own != ink {
            let by_own = distances(&own, win.w, brush.size);
            ink.iter_mut().zip(&own).for_each(|(ink, own)| *ink &= !*own);
            let by_panel = distances(&ink, win.w, brush.size + 4);
            let by_room = distances(&room, win.w, brush.size + 4);
            for i in (0..cover.len()).filter(|i| by_panel[*i] < u8::MAX && by_room[*i] == u8::MAX) {
                cover[i] = cover[i].min(((brush.size as f32 * 0.6 + 1.0 - f32::from(by_own[i]) / FINE).clamp(0.0, 1.0) * 255.0) as u8);
            }
        }
        if !words.is_empty() {
            // Light words keep the dark around them.
            let from = distances(&words, win.w, 5);
            cover.iter_mut().zip(from).for_each(|(c, d)| *c = (*c).min(((f32::from(d) / FINE - 3.0).clamp(0.0, 1.0) * 255.0) as u8));
        }
        // The brush leaves other corners out too. Those that belong to the strokes stay whole.
        let mut corners = Groups::new(|i| cover[i] > 0 && gap[at(i)], win.w, win.h, true);
        let (corner_of, corners_n) = corners.numbered();
        let mut share = vec![(0u32, 0u32); corners_n];
        for (r, k) in corners.runs.iter().zip(&corner_of) {
            for x in r.x0 as usize..=r.x1 as usize {
                share[*k as usize].0 += 1;
                share[*k as usize].1 += u32::from(close[square(r.y as usize * win.w + x)]);
            }
        }
        for (r, _) in corners.runs.iter().zip(&corner_of).filter(|(_, k)| share[**k as usize].1 * 2 < share[**k as usize].0) {
            cover[r.y as usize * win.w + r.x0 as usize..=r.y as usize * win.w + r.x1 as usize].fill(0);
        }
        out.push(Patch { x: win.x, y: win.y, w: win.w, cover });
    }
    out
}

/// Takes the panels along the gap out of the ink: their edge is straight for `long` pixels at least. What is up to
/// `deep` pixels behind it goes too.
fn off_panels(ink: &mut [bool], gap: impl Fn(usize) -> bool, w: usize, long: usize, deep: usize) {
    let (h, drawn) = (ink.len() / w, ink.to_vec());
    // Lines across, then lines down.
    for (lines, along, step, next) in [(h, w, 1, w), (w, h, w, 1)] {
        for line in 0..lines {
            let mut from = 0;
            for k in 0..=along {
                if k < along && drawn[line * next + k * step] {
                    continue;
                }
                for i in (from..k).filter(|_| k - from >= long).map(|k| line * next + k * step) {
                    let on_gap = |side: Option<usize>| side.is_some_and(|j| j < ink.len() && gap(j));
                    if line >= 1 && on_gap(i.checked_sub(next)) || line >= 2 && on_gap(i.checked_sub(2 * next)) {
                        (0..=deep.min(lines - 1 - line)).for_each(|d| ink[i + d * next] = false);
                    } else if line + 1 < lines && on_gap(Some(i + next)) || line + 2 < lines && on_gap(Some(i + 2 * next)) {
                        (0..=deep.min(line)).for_each(|d| ink[i - d * next] = false);
                    }
                }
                from = k + 1;
            }
        }
    }
}

/// Along the page's edge the margin can be narrower than the brush: it fits in there all the same where the
/// edge is free for `long` pixels.
fn margins(places: &mut [bool], free: impl Fn(usize) -> bool, win: Window, w: usize, long: usize) {
    for x in [0, w - 1].into_iter().filter(|x| (win.x..win.x + win.w).contains(x)) {
        let mut from = 0;
        for y in 0..=win.h {
            if y == win.h || !free(y * win.w + x - win.x) {
                if y - from > long {
                    (from..y).for_each(|y| places[y * win.w + x - win.x] = true);
                }
                from = y + 1;
            }
        }
    }
}

/// The gap can have run in between the rays of a bubble. What is shut in by strokes alone is the inside:
/// its runs, and whether it's big enough for a bubble. A piece of gutter between panels isn't.
fn enclosed(places: &[bool], stroked: impl Fn(usize) -> bool, w: usize, size: usize) -> Vec<(Run, bool)> {
    let h = places.len() / w;
    let mut rooms = Groups::new(|i| places[i], w, h, false);
    let (of, count) = rooms.numbered();
    // Per room: its size, whether it reaches the edge of the window, its ends and those at strokes, its box.
    let mut seen = vec![(0usize, false, 0u32, 0u32, NOWHERE); count];
    for (r, room) in rooms.runs.iter().zip(&of) {
        let s = &mut seen[*room as usize];
        let (y, x0, x1) = (r.y as usize, r.x0 as usize, r.x1 as usize);
        s.0 += x1 + 1 - x0;
        s.1 |= x0 == 0 || y == 0 || x1 == w - 1 || y == h - 1;
        s.2 += 2;
        s.4 = around_run(s.4, r);
        s.3 += u32::from(stroked(y * w + x0.saturating_sub(size))) + u32::from(stroked(y * w + (x1 + size).min(w - 1)));
    }
    let inside = |s: &(usize, bool, u32, u32, Bounds)| {
        let slim = (s.4.1 - s.4.0).min(s.4.3 - s.4.2) < size as u32;
        !s.1 && s.3 * 20 > s.2 * 11 && (!slim || s.0 < 2 * size * size)
    };
    rooms.runs.into_iter().zip(of).filter(|(_, room)| inside(&seen[*room as usize])).map(|(r, room)| (r, seen[room as usize].0 * 12 > w * h)).collect()
}

/// The ink that stands free: lettering and dots. Not art or an outline of `big` pixels each way, nor the dots of
/// a tone that's `solid`, nor rays: straight, thin, at least `long` pixels, and nearly all there is `here`.
fn free_marks(ink: &[bool], here: impl Fn(usize) -> bool, solid: impl Fn(usize) -> bool, w: usize, big: usize, long: usize) -> Vec<bool> {
    let mut marks = Groups::new(|i| ink[i], w, ink.len() / w, true);
    let (of, count) = marks.numbered();
    // Per mark: its box, whether it's in something solid, how much of it is here, and its pixels: how many, and
    // x, y, xx, xy, yy added up.
    let mut seen = vec![(NOWHERE, false, 0u32, [0f64; 6]); count];
    for (r, mark) in marks.runs.iter().zip(&of) {
        let (b, held, near, sums) = &mut seen[*mark as usize];
        let row = r.y as usize * w;
        *held |= solid(row + r.x0 as usize);
        *near += (r.x0..=r.x1).filter(|x| here(row + *x as usize)).count() as u32;
        *b = around_run(*b, r);
        let y = f64::from(r.y);
        for x in (r.x0..=r.x1).map(f64::from) {
            [1.0, x, y, x * x, x * y, y * y].iter().zip(sums.iter_mut()).for_each(|(v, sum)| *sum += v);
        }
    }
    let (mut free, mut rays, mut others) = (vec![false; count], Vec::new(), 0);
    for (mark, (b, held, near, [n, x, y, xx, xy, yy])) in seen.into_iter().enumerate() {
        let (bw, bh) = ((b.1 - b.0 + 1) as usize, (b.3 - b.2 + 1) as usize);
        if bw.min(bh) >= big || held && bw.max(bh) < long {
            continue;
        }
        free[mark] = true;
        // How far it stretches along itself and across.
        let (xx, xy, yy) = (xx / n - x * x / n / n, xy / n - x * y / n / n, yy / n - y * y / n / n);
        let (mid, off) = ((xx + yy) / 2.0, ((xx - yy) / 2.0).hypot(xy));
        let (along, across) = (mid + off, (mid - off).max(0.08));
        if bw.max(bh) < long || f64::from(near) * 2.0 < n {
            continue;
        }
        // No holes or bends in it, and not as thick, as a word in one piece is.
        let thick = (12.0 * across).sqrt();
        if along > 9.0 * across && n > 8.0 * (along * across).sqrt() && thick < long as f64 * 0.7 { rays.push(mark) } else { others += 1 }
    }
    if rays.len() >= 8 && rays.len() > 3 * others {
        rays.into_iter().for_each(|mark| free[mark] = false);
    }
    let mut out = vec![false; ink.len()];
    for (r, _) in marks.runs.iter().zip(&of).filter(|(_, mark)| free[**mark as usize]) {
        out[r.y as usize * w + r.x0 as usize..=r.y as usize * w + r.x1 as usize].fill(true);
    }
    out
}

/// Takes the marks `loose` tells out of the ink, unless they all but touch the rest of it. Gives those marks.
fn drop_words(ink: &mut [bool], loose: impl Fn(usize) -> bool, w: usize) -> Vec<bool> {
    let fixed: Vec<bool> = ink.iter().enumerate().map(|(i, ink)| *ink && !loose(i)).collect();
    let near = distances(&fixed, w, 4);
    let mut marks = Groups::new(|i| ink[i] && !fixed[i], w, ink.len() / w, true);
    let (of, count) = marks.numbered();
    let mut joined = vec![false; count];
    let span = |r: &Run| r.y as usize * w + r.x0 as usize..=r.y as usize * w + r.x1 as usize;
    for (r, mark) in marks.runs.iter().zip(&of) {
        joined[*mark as usize] |= near[span(r)].iter().any(|d| *d < u8::MAX);
    }
    let mut words = vec![false; ink.len()];
    for (r, _) in marks.runs.iter().zip(&of).filter(|(_, mark)| !joined[**mark as usize]) {
        ink[span(r)].fill(false);
        words[span(r)].fill(true);
    }
    words
}

/// Words and title logos that the edge of a gap runs through, where the white has no line around it. Half
/// dark they can't be read, so all of the text stays on its own white.
fn torn(gap: &mut [bool], turned: &mut [u8], lo: &[u8], level: u8, w: usize, h: usize) -> Vec<Patch> {
    // Where dark and white meet with nothing in between.
    let mut seam = vec![false; w * h];
    let mut any = false;
    for i in by_gap(gap, w).into_iter().filter(|&i| turned[i] <= LOOSE && lo[i] >= level) {
        any = true;
        let (x, y) = (i % w, i / w);
        for ny in y.saturating_sub(3)..(y + 4).min(h) {
            seam[ny * w + x.saturating_sub(3)..ny * w + (x + 4).min(w)].fill(true);
        }
    }
    if !any {
        return Vec::new();
    }
    let mut inks = Groups::new(|i| !gap[i] && lo[i] < 150, w, h, true);
    let (of, count) = inks.numbered();
    #[derive(Clone, Copy)]
    struct Ink {
        x0: u32,
        x1: u32,
        y0: u32,
        y1: u32,
        torn: u32,
        turned: bool,
    }
    let mut seen = vec![Ink { x0: u32::MAX, x1: 0, y0: u32::MAX, y1: 0, torn: 0, turned: false }; count];
    for (r, ink) in inks.runs.iter().zip(&of) {
        let k = &mut seen[*ink as usize];
        (k.x0, k.x1, k.y0, k.y1) = (k.x0.min(r.x0), k.x1.max(r.x1), k.y0.min(r.y), k.y1.max(r.y));
        let span = r.y as usize * w + r.x0 as usize..=r.y as usize * w + r.x1 as usize;
        k.torn += seam[span.clone()].iter().filter(|s| **s).count() as u32;
        k.turned |= turned[*span.start()] > LOOSE;
    }
    let wide = w as u32;
    // Boxes around what is cut through, how tall its letters are, and whether it's a title logo.
    let mut boxes: Vec<(Bounds, f32, bool)> = Vec::new();
    // A title logo hangs together and stands free: rows of letters, not mostly white like a bubble.
    let mut pieces = Groups::new(|i| !gap[i], w, h, true);
    let (of, count) = pieces.numbered();
    let mut logos: Vec<(Bounds, u32)> = vec![((u32::MAX, 0, u32::MAX, 0), 0); count];
    for (r, piece) in pieces.runs.iter().zip(&of) {
        let (b, area) = &mut logos[*piece as usize];
        *b = (b.0.min(r.x0), b.1.max(r.x1), b.2.min(r.y), b.3.max(r.y));
        *area += r.x1 - r.x0 + 1;
    }
    let shaped: Vec<bool> = logos
        .iter()
        .map(|(b, _)| {
            let (bw, bh) = (b.1 - b.0 + 1, b.3 - b.2 + 1);
            b.0 > 0 && (b.1 as usize) < w - 1 && bw * 4 >= wide && bw * 5 <= wide * 4 && bh * 12 >= wide && bh * 20 <= wide * 9
        })
        .collect();
    // White pixels, those cut through, and strokes begun.
    let mut looks = vec![(0u32, 0u32, 0u32); count];
    for (r, piece) in pieces.runs.iter().zip(&of).filter(|(_, piece)| shaped[**piece as usize]) {
        let (white, cut, strokes) = &mut looks[*piece as usize];
        let row = r.y as usize * w;
        for i in row + r.x0 as usize..=row + r.x1 as usize {
            let page = lo[i] >= level;
            *white += u32::from(page);
            *cut += u32::from(page && turned[i] <= LOOSE && beside(i, w, h).any(|j| gap[j]));
            *strokes += u32::from(lo[i] < 150 && (i == row || lo[i - 1] >= 150));
        }
    }
    for ((b, area), (white, cut, strokes)) in logos.into_iter().zip(looks) {
        if cut > 5 && white * 20 < area * 9 && strokes >= 4 * (b.3 - b.2 + 1) {
            boxes.push((b, w as f32 / 20.0, true));
        }
    }
    drop((pieces, of));
    // Letters, or a few that touch. Not dots, and not panels.
    seen.retain(|k| {
        let (bw, bh) = (k.x1 - k.x0 + 1, k.y1 - k.y0 + 1);
        bw * 4 <= wide * 3 && bh * 4 <= wide && bw.max(bh) * 200 >= wide
    });
    if seen.len() > 8000 {
        return Vec::new();
    }
    seen.sort_unstable_by_key(|k| k.y0);
    let mut text: Vec<u32> = (0..seen.len() as u32).collect();
    let tallest = seen.iter().map(|k| k.y1 - k.y0 + 1).max().unwrap_or(0);
    for a in 0..seen.len() {
        let ka = seen[a];
        let ha = ka.y1 - ka.y0 + 1;
        for (b, kb) in seen.iter().enumerate().skip(a + 1) {
            if kb.y0 > ka.y1 + tallest {
                break;
            }
            let hb = kb.y1 - kb.y0 + 1;
            let far = ka.x0.max(kb.x0).saturating_sub(ka.x1.min(kb.x1)).max(kb.y0.saturating_sub(ka.y1));
            // As far apart as words and lines are.
            if far * 10 <= ha.min(hb).max(ha.max(hb) / 3) * 8 {
                unite(&mut text, a as u32, b as u32);
            }
        }
    }
    let mut groups: std::collections::HashMap<u32, Vec<Ink>> = std::collections::HashMap::new();
    for (k, ink) in seen.iter().enumerate() {
        groups.entry(root_of(&mut text, k as u32)).or_default().push(*ink);
    }
    let join = |a: Bounds, k: &Ink| (a.0.min(k.x0), a.1.max(k.x1), a.2.min(k.y0), a.3.max(k.y1));
    let fits = |b: Bounds| (b.1 - b.0) * 20 <= wide * 19 && (b.3 - b.2) * 8 <= wide * 5;
    for inks in groups.values() {
        let cut = inks.iter().filter(|k| k.torn > 2).count();
        let around = inks.iter().fold((u32::MAX, 0, u32::MAX, 0), join);
        // Most of a text by a gap is on it. Of the lines of a drawing only a few come near one.
        let (light, near) = (inks.iter().filter(|k| k.turned).count(), inks.iter().filter(|k| k.turned || k.torn > 0).count());
        if cut < 2 || inks.len() < 4 || light == 0 || near * 20 < inks.len() * 9 || !fits(around) {
            continue;
        }
        let mut heights: Vec<u32> = inks.iter().map(|k| k.y1 - k.y0 + 1).collect();
        heights.sort_unstable();
        boxes.push((around, heights[heights.len() / 2] as f32, false));
    }
    boxes.sort_unstable_by_key(|b| b.0);
    let meet = |b: Bounds, k: &Ink, pad: u32| k.x0 <= b.1 + pad && b.0 <= k.x1 + pad && k.y0 <= b.3 + pad && b.2 <= k.y1 + pad;
    let mut patches = Vec::new();
    // And around all that these boxes touch.
    while let Some((mut around, tall, logo)) = boxes.pop() {
        loop {
            let more = seen.iter().filter(|k| meet(around, k, tall as u32 / 2)).fold(around, join);
            if more == around || !fits(more) {
                break;
            }
            around = more;
        }
        boxes.retain(|(b, ..)| !(b.0 >= around.0 && b.1 <= around.1 && b.2 >= around.2 && b.3 <= around.3));
        // Close around the letters: small ones share their white with the lines above and below.
        let margin = (tall * 0.3).clamp(2.0, (w as f32 / 130.0).max(3.0));
        // Not in between two lines of a text either.
        let brush = Brush { size: ((margin * 2.0) as usize + 1).max(if logo { 0 } else { (tall as usize).min(w / 50).min(27) }), margin };
        let win = Window::around(around, brush.size * 2 + 1, w, h);
        let at = |i: usize| (win.y + i / win.w) * w + win.x + i % win.w;
        let mut ink = vec![false; win.w * win.h];
        for k in seen.iter().filter(|k| meet(around, k, 0)) {
            // With its soft edge.
            let own = Window::around((k.x0, k.x1, k.y0, k.y1), 2, w, h);
            for p in own.pixels(w).filter(|p| !gap[*p] && lo[*p] < level.saturating_sub(12)) {
                if let Some(i) = win.find(p, w) {
                    ink[i] = true;
                }
            }
        }
        let places = brush.places(&ink, |_| true, win.w);
        let cover = brush.leaves(&places, |_| true, win.w);
        // All on clean white: then it can turn light like any other text.
        let covered = || cover.iter().enumerate().filter(|(_, c)| **c > 128).map(|(i, _)| at(i));
        let near = distances(&ink.iter().enumerate().map(|(i, _)| lo[at(i)] < 150).collect::<Vec<_>>(), win.w, 3);
        let toned = cover.iter().enumerate().filter(|(i, c)| **c > 128 && near[*i] == u8::MAX && lo[at(*i)] < level).count();
        if tall * 12.0 < w as f32 && toned * 200 < covered().count() {
            for i in brush.leaves(&places, |_| false, win.w).iter().enumerate().filter(|(_, c)| **c > 100).map(|(i, _)| i) {
                let p = at(i);
                if !gap[p] && turned[p] <= LOOSE {
                    if ink[i] { turned[p] = TURNED } else { gap[p] = true }
                }
            }
            // And the white shut in between them and what is next to them.
            let rim = win.pixels(w).filter(|p| gap[*p]).collect();
            creep(gap, |p| lo[p] >= level, w, h, brush.size * 2, rim);
            continue;
        }
        // In a glow that fades out by itself they need no more.
        if toned * 5 > covered().count() {
            continue;
        }
        patches.push(Patch { x: win.x, y: win.y, w: win.w, cover });
    }
    patches
}

/// Black lettering that hangs out over the edge of a panel. It's one with the picture, so it can't turn
/// light, and black on the dark it would be gone: it keeps a narrow edge of the page's white, as such
/// lettering often has inside a picture anyway.
fn halo(img: &RgbImage, gap: &[bool], turned: &mut [u8], thick: &[bool], w: usize, h: usize) -> Vec<Patch> {
    // What sticks out is what is too narrow for a panel.
    let mut parts = Groups::new(|i| !gap[i] && turned[i] <= LOOSE && !thick[i / w / 4 * w.div_ceil(4) + i % w / 4], w, h, true);
    let (of, count) = parts.numbered();
    // Per part: its size, how much of it is black, how much light, and how much of its edge is on the gap.
    let mut seen = vec![[0u32; 4]; count];
    let mut boxes: Vec<Bounds> = vec![NOWHERE; count];
    for (r, part) in parts.runs.iter().zip(&of) {
        let b = &mut boxes[*part as usize];
        *b = around_run(*b, r);
        seen[*part as usize][0] += r.x1 - r.x0 + 1;
    }
    let wide = w as u32;
    let sized = |p: &[u32; 4], b: &Bounds| p[0] * 900 > wide * wide && (b.3 - b.2) * 25 > wide && (b.3 - b.2) * 5 < wide * 3;
    for (r, part) in parts.runs.iter().zip(&of) {
        let p = &mut seen[*part as usize];
        if !sized(p, &boxes[*part as usize]) {
            continue;
        }
        for x in r.x0..=r.x1 {
            let c = img.get_pixel(x, r.y).0;
            p[1] += u32::from(c[0].max(c[1]).max(c[2]) < 150);
            p[2] += u32::from(darkest(c) > 200);
            p[3] += beside(r.y as usize * w + x as usize, w, h).filter(|j| gap[*j]).count() as u32;
        }
    }
    let is_text = |part: usize| {
        let [area, black, light, edge] = seen[part];
        // Strokes: a long edge for their size, unlike a corner of a panel or a head of hair. But thicker
        // than the lines of a drawing, and not the black side of a scan.
        sized(&seen[part], &boxes[part]) && black * 20 > area * 13 && light * 10 < area * 3 && u64::from(edge) * u64::from(edge) > 40 * u64::from(area) && area * 400 > edge * wide
    };
    let texts: Vec<usize> = (0..count).filter(|part| is_text(*part)).collect();
    if texts.is_empty() {
        return Vec::new();
    }
    // Letters of the same sound effect that stand free have turned: half light, half dark is worse.
    let mut free = Groups::new(|i| turned[i] >= TURNED, w, h, true);
    let (free_of, free_n) = free.numbered();
    let mut free_boxes: Vec<Bounds> = vec![NOWHERE; free_n];
    for (r, k) in free.runs.iter().zip(&free_of) {
        let b = &mut free_boxes[*k as usize];
        *b = around_run(*b, r);
    }
    let brush = {
        let margin = (w as f32 / 150.0).max(3.0);
        Brush { size: margin as usize * 2, margin }
    };
    let mut out = Vec::new();
    for part in texts {
        let b = boxes[part];
        let near = |f: &Bounds| {
            let pad = (b.3 - b.2) / 4;
            (f.3 - f.2) * 25 > wide && f.0 <= b.1 + pad && b.0 <= f.1 + pad && f.2 <= b.3 + pad && b.2 <= f.3 + pad
        };
        let with: Vec<bool> = free_boxes.iter().map(near).collect();
        let all = free_boxes.iter().zip(&with).filter(|(_, w)| **w).fold(b, |a, (f, _)| (a.0.min(f.0), a.1.max(f.1), a.2.min(f.2), a.3.max(f.3)));
        let win = Window::around(all, brush.size * 2 + 1, w, h);
        let mut ink = vec![false; win.w * win.h];
        let mut draw = |r: &Run| {
            let at = (r.y as usize - win.y) * win.w;
            ink[at + r.x0 as usize - win.x..=at + r.x1 as usize - win.x].fill(true);
        };
        parts.runs.iter().zip(&of).filter(|(_, p)| **p as usize == part).for_each(|(r, _)| draw(r));
        free.runs.iter().zip(&free_of).filter(|(_, k)| with[**k as usize]).for_each(|(r, _)| draw(r));
        let cover = brush.leaves(&brush.places(&ink, |_| true, win.w), |_| true, win.w);
        out.push(Patch { x: win.x, y: win.y, w: win.w, cover });
    }
    out
}

/// How bright a colour looks, 0 to 1: blue and red far less than green.
fn glow(c: [f32; 3]) -> f32 {
    let line = c.map(|c| (c / 255.0).powf(2.2));
    line[0] * 0.2126 + line[1] * 0.7152 + line[2] * 0.0722
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    const W: u32 = 400;
    const NIGHT: [u8; 3] = [DARK as u8; 3];

    fn page(h: u32) -> RgbImage {
        RgbImage::from_pixel(W, h, Rgb([255; 3]))
    }
    fn block(img: &mut RgbImage, x: u32, y: u32, w: u32, h: u32, c: [u8; 3]) {
        for yy in y..y + h {
            for xx in x..x + w {
                img.put_pixel(xx, yy, Rgb(c));
            }
        }
    }
    fn ring(img: &mut RgbImage, cx: i32, cy: i32, r: i32, thick: i32) {
        for y in cy - r..=cy + r {
            for x in cx - r..=cx + r {
                let d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
                if d <= r * r && d >= (r - thick) * (r - thick) {
                    img.put_pixel(x as u32, y as u32, Rgb([0; 3]));
                }
            }
        }
    }

    #[test]
    fn gaps_turn_dark_and_art_stays() {
        let mut img = page(600);
        block(&mut img, 40, 100, 320, 200, [180, 60, 40]);
        block(&mut img, 100, 150, 60, 60, [255; 3]); // white inside the panel
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(5, 5).0, [DARK as u8; 3]);
        assert_eq!(img.get_pixel(200, 400).0, [DARK as u8; 3]);
        assert_eq!(img.get_pixel(200, 250).0, [180, 60, 40]);
        assert_eq!(img.get_pixel(130, 180).0, [255; 3], "white in the art stays");
    }

    #[test]
    fn a_bubble_in_the_gap_keeps_its_white_and_its_words() {
        let mut img = page(500);
        ring(&mut img, 200, 250, 120, 5);
        block(&mut img, 180, 240, 40, 10, [0; 3]); // words
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(20, 250).0, [DARK as u8; 3]);
        assert_eq!(img.get_pixel(200, 200).0, [255; 3]);
        assert_eq!(img.get_pixel(200, 245).0, [0; 3]);
    }

    #[test]
    fn a_hairline_break_does_not_let_the_dark_in() {
        let mut img = page(500);
        ring(&mut img, 200, 250, 120, 5);
        block(&mut img, 200, 130, 2, 6, [255; 3]);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(200, 200).0, [255; 3]);
    }

    #[test]
    fn words_on_the_gap_turn_light() {
        let mut img = page(300);
        block(&mut img, 200, 100, 6, 20, [0; 3]);
        assert!(darken(&mut img));
        assert!(img.get_pixel(202, 110).0[0] > 200);
    }

    #[test]
    fn holes_in_coloured_letters_go_dark_but_small_bubbles_and_drawings_keep_their_white() {
        let mut img = page(400);
        block(&mut img, 100, 100, 40, 40, [200, 30, 30]); // a red "o"
        block(&mut img, 114, 114, 12, 12, [255; 3]);
        ring(&mut img, 200, 120, 22, 3); // a small bubble
        block(&mut img, 280, 100, 40, 20, [200, 30, 30]); // a drawing in two colours
        block(&mut img, 280, 120, 40, 20, [30, 60, 200]);
        block(&mut img, 294, 112, 12, 12, [255; 3]);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(120, 120).0, [DARK as u8; 3], "inside the letter");
        assert_eq!(img.get_pixel(105, 105).0, [200, 30, 30], "the letter keeps its colour");
        assert_eq!(img.get_pixel(200, 120).0, [255; 3], "the bubble");
        assert_eq!(img.get_pixel(300, 118).0, [255; 3], "the drawing");
    }

    #[test]
    fn thin_grey_print_turns_light_too() {
        let mut img = page(300);
        block(&mut img, 200, 100, 3, 14, [150; 3]);
        assert!(darken(&mut img));
        assert!(img.get_pixel(201, 107).0[0] > 90, "{:?}", img.get_pixel(201, 107));
    }

    #[test]
    fn full_page_art_and_a_glow_at_the_side_are_left_alone() {
        let mut art = RgbImage::from_fn(W, 600, |x, y| Rgb([(x / 2) as u8, 90, (y / 4) as u8]));
        assert!(!darken(&mut art));
        // White at the left edge that fades into blue.
        let mut glow = RgbImage::from_fn(W, 600, |x, _| {
            let v = 255u32.saturating_sub(x.saturating_sub(60)).max(30) as u8;
            Rgb([v, v, v.max(120)])
        });
        let before = glow.clone();
        assert!(!darken(&mut glow));
        assert!(glow == before);
    }

    #[test]
    fn a_bubble_or_a_picture_cut_off_by_the_page_stays_white() {
        let mut img = page(900);
        block(&mut img, 0, 100, W, 700, [90, 110, 140]); // a panel right up to both sides
        for y in 250..=550i32 {
            for x in 0..=130i32 {
                let d = x * x + (y - 400) * (y - 400);
                if d <= 130 * 130 {
                    img.put_pixel(x as u32, y as u32, Rgb(if d <= 126 * 126 { [255; 3] } else { [0; 3] }));
                }
            }
        }
        block(&mut img, 40, 395, 30, 10, [0; 3]); // words
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(200, 50).0, [DARK as u8; 3], "the gap above");
        assert_eq!(img.get_pixel(5, 400).0, [255; 3], "the bubble");
        assert_eq!(img.get_pixel(50, 400).0, [0; 3], "its words");
    }

    #[test]
    fn white_in_a_grey_panel_stays() {
        let mut img = page(400);
        block(&mut img, 60, 80, 260, 180, [120; 3]);
        block(&mut img, 120, 120, 90, 60, [255; 3]);
        block(&mut img, 150, 140, 20, 10, [0; 3]);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(130, 130).0, [255; 3]);
        assert_eq!(img.get_pixel(160, 145).0, [0; 3]);
        assert_eq!(img.get_pixel(70, 90).0, [120; 3]);
    }

    #[test]
    fn dark_colours_turn_light_and_keep_their_hue() {
        let mut img = page(300);
        block(&mut img, 200, 100, 6, 20, [10, 20, 110]);
        block(&mut img, 220, 100, 6, 20, [110, 10, 15]);
        assert!(darken(&mut img));
        let (blue, red) = (img.get_pixel(202, 110).0, img.get_pixel(222, 110).0);
        assert!(blue[0] > 90 && blue[2] > blue[0] + 40, "{blue:?}");
        assert!(red[2] > 90 && red[0] > red[2] + 40, "{red:?}");
    }

    #[test]
    fn soft_edges_and_noise_leave_no_pale_specks() {
        let mut img = page(300);
        block(&mut img, 196, 96, 14, 28, [226; 3]); // what a JPEG leaves around a letter
        block(&mut img, 199, 99, 8, 22, [150; 3]);
        block(&mut img, 200, 100, 6, 20, [0; 3]);
        block(&mut img, 300, 100, 2, 2, [222; 3]); // and further away
        block(&mut img, 40, 200, 300, 60, [128; 3]); // half a pixel of a panel's line
        block(&mut img, 41, 201, 298, 58, [0; 3]);
        assert!(darken(&mut img));
        assert!(img.get_pixel(197, 97).0[0] < 40, "{:?}", img.get_pixel(197, 97));
        assert_eq!(img.get_pixel(300, 100).0, [DARK as u8; 3]);
        assert!(img.get_pixel(40, 230).0[0] < 40, "{:?}", img.get_pixel(40, 230));
        assert!(img.get_pixel(202, 110).0[0] > 200);
    }

    #[test]
    fn a_big_thin_o_in_a_line_of_letters_is_one_of_them() {
        let mut img = page(300);
        ring(&mut img, 200, 120, 20, 2);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(200, 120).0, [255; 3], "on its own it's a small bubble");
        let mut img = page(300);
        ring(&mut img, 200, 120, 20, 2);
        block(&mut img, 170, 100, 4, 40, [0; 3]);
        block(&mut img, 228, 100, 4, 40, [0; 3]);
        assert!(darken(&mut img));
        assert!(img.get_pixel(200, 120).0[0] < 40, "{:?}", img.get_pixel(200, 120));
        assert!(img.get_pixel(200, 101).0[0] > 200, "{:?}", img.get_pixel(200, 101));
    }

    #[test]
    fn a_piece_of_gutter_between_two_bubbles_goes_dark_too() {
        let mut img = page(600);
        block(&mut img, 20, 40, 360, 240, [60, 90, 120]);
        block(&mut img, 20, 300, 360, 240, [60, 90, 120]);
        for cx in [90, 310] {
            for y in 250..=330 {
                for x in cx - 40..=cx + 40 {
                    if (x - cx) * (x - cx) + (y - 290) * (y - 290) <= 40 * 40 {
                        img.put_pixel(x as u32, y as u32, Rgb([255; 3]));
                    }
                }
            }
            ring(&mut img, cx, 290, 40, 3);
        }
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(200, 290).0, [DARK as u8; 3], "between them");
        assert_eq!(img.get_pixel(90, 290).0, [255; 3], "a bubble");
    }

    #[test]
    fn yellowed_paper_is_page_white_but_a_pale_sky_is_not() {
        let mut img = RgbImage::from_pixel(W, 400, Rgb([248, 240, 226]));
        block(&mut img, 40, 100, 320, 200, [40; 3]);
        block(&mut img, 100, 40, 6, 20, [30; 3]);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(5, 5).0, [DARK as u8; 3]);
        assert!(img.get_pixel(102, 50).0[0] > 170, "{:?}", img.get_pixel(102, 50));
        let mut sky = RgbImage::from_pixel(W, 400, Rgb([226, 236, 250]));
        block(&mut sky, 40, 100, 320, 200, [40; 3]);
        assert!(!darken(&mut sky));
    }

    #[test]
    fn white_that_fades_into_a_picture_fades_from_the_dark() {
        let mut img = RgbImage::from_fn(W, 600, |_, y| Rgb([255u32.saturating_sub(y.saturating_sub(300)).max(60) as u8; 3]));
        block(&mut img, 0, 100, W, 20, [0; 3]);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(200, 200).0, [DARK as u8; 3]);
        for y in 200..599 {
            let (a, b) = (img.get_pixel(200, y).0[0], img.get_pixel(200, y + 1).0[0]);
            assert!(a.abs_diff(b) < 12, "a step at {y}: {a} {b}");
        }
    }

    #[test]
    fn a_black_effect_over_a_panels_edge_keeps_a_light_edge() {
        let mut img = page(500);
        block(&mut img, 0, 200, W, 240, [70, 90, 150]);
        block(&mut img, 100, 120, 14, 130, [0; 3]); // half on the gap, half on the picture
        block(&mut img, 80, 140, 60, 12, [0; 3]);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(20, 60).0, [DARK as u8; 3]);
        assert_eq!(img.get_pixel(107, 130).0, [0; 3], "the letter is as it was");
        assert!(img.get_pixel(98, 130).0[0] > 180, "{:?}", img.get_pixel(98, 130));
        assert_eq!(img.get_pixel(85, 130).0, [DARK as u8; 3], "but not far around it");
    }

    #[test]
    fn words_the_dark_would_cut_through_stay_on_their_white() {
        // A grey tone runs out under the words, as the shading of a drawing without a frame does.
        let mut img = page(400);
        block(&mut img, 0, 300, 200, 60, [90; 3]);
        for row in 0..5 {
            for col in 0..12 {
                block(&mut img, 120 + col * 9, 100 + row * 14, 6, 10, [0; 3]);
            }
        }
        let clean = img.clone();
        // Dots that shut some of the white between the words in.
        for y in (92..176).step_by(3) {
            for x in (40..176).step_by(3) {
                if img.get_pixel(x, y).0 == [255; 3] {
                    img.put_pixel(x, y, Rgb([225; 3]));
                }
            }
        }
        for mut img in [clean, img] {
            assert!(darken(&mut img));
            let ink: Vec<u8> = (0..60).map(|k| img.get_pixel(123 + k % 12 * 9, 105 + k / 12 * 14).0[0]).collect();
            assert!(ink.iter().all(|v| *v < 60) || ink.iter().all(|v| *v > 180), "all light or all dark: {ink:?}");
        }
    }

    #[test]
    fn white_letters_with_a_black_outline_stay_white() {
        let mut img = page(300);
        for k in 0..6 {
            block(&mut img, 100 + k * 30, 100, 18, 30, [0; 3]);
            block(&mut img, 104 + k * 30, 104, 10, 22, [255; 3]);
        }
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(109, 115).0, [255; 3]);
        assert!(img.get_pixel(101, 115).0[0] < 30);
    }

    #[test]
    fn a_blank_slice_is_all_gap() {
        let mut img = page(50);
        assert!(darken(&mut img));
        assert!(img.pixels().all(|p| p.0 == [DARK as u8; 3]));
    }

    /// A panel with its frame, in a grey tone.
    fn panel(img: &mut RgbImage, x: u32, y: u32, w: u32, h: u32) {
        block(img, x, y, w, h, [0; 3]);
        block(img, x + 2, y + 2, w - 4, h - 4, [140; 3]);
    }

    #[test]
    fn white_of_a_picture_that_runs_off_one_side_stays() {
        let mut img = page(600);
        panel(&mut img, 40, 40, 360, 240); // off the page at the right
        block(&mut img, 360, 120, 40, 80, [0; 3]);
        block(&mut img, 362, 122, 38, 76, [255; 3]); // a poster in it
        panel(&mut img, 40, 300, 320, 260);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(390, 160).0, [255; 3], "the poster");
        assert_eq!(img.get_pixel(380, 450).0, [DARK as u8; 3], "the margin");
        assert_eq!(img.get_pixel(200, 290).0, [DARK as u8; 3], "the gutter");
    }

    #[test]
    fn a_white_panel_that_runs_off_the_page_is_no_margin() {
        let mut img = page(600);
        block(&mut img, 0, 300, 120, 300, [0; 3]);
        block(&mut img, 0, 303, 117, 297, [255; 3]); // white, up to its line
        panel(&mut img, 140, 300, 220, 260);
        panel(&mut img, 40, 40, 320, 240);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(50, 450).0, [255; 3]);
        assert_eq!(img.get_pixel(129, 450).0, [DARK as u8; 3], "the gutter beside it");
    }

    #[test]
    fn a_panel_without_a_side_line_ends_in_line_with_the_others() {
        let mut img = page(600);
        panel(&mut img, 40, 20, 320, 120);
        panel(&mut img, 40, 150, 320, 90);
        // A figure on white, right between two frames.
        for y in 240..400 {
            let half = 40 + (y as i32 - 240) / 4 + (y as i32 * 7 % 11);
            block(&mut img, (200 - half) as u32, y, 2 * half as u32, 1, [90; 3]);
        }
        panel(&mut img, 40, 400, 320, 180);
        assert!(darken(&mut img));
        for y in [260, 320, 390] {
            assert_eq!(img.get_pixel(20, y).0, [DARK as u8; 3], "the margin");
            assert_eq!(img.get_pixel(380, y).0, [DARK as u8; 3], "the margin");
            assert_eq!(img.get_pixel(50, y).0, [255; 3], "in the panel");
            assert_eq!(img.get_pixel(350, y).0, [255; 3], "in the panel");
        }
        assert_eq!(img.get_pixel(200, 145).0, [DARK as u8; 3], "a gutter");
    }

    #[test]
    fn a_gutter_from_the_top_of_the_page_to_its_bottom_goes_dark() {
        let mut img = page(600);
        for y in 0..600 {
            let x = 190 + y / 20; // a bit slanted
            block(&mut img, 0, y, x, 1, [140; 3]);
            block(&mut img, x - 3, y, 3, 1, [0; 3]);
            block(&mut img, x + 14, y, W - x - 14, 1, [140; 3]);
            block(&mut img, x + 14, y, 3, 1, [0; 3]);
        }
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(212, 300).0, [DARK as u8; 3]);
    }

    #[test]
    fn a_gutter_behind_bubbles_is_dark_on_every_side_of_them() {
        // No margins: the panels run off the page, and the bubbles cut the gutter in three.
        let mut img = page(500);
        panel(&mut img, 0, 0, W, 240);
        panel(&mut img, 0, 262, W, 238);
        for (cx, r) in [(120i32, 34), (170, 30), (240, 34)] {
            for y in 251 - r..=251 + r {
                for x in cx - r..=cx + r {
                    let d = (x - cx) * (x - cx) + (y - 251) * (y - 251);
                    if d <= r * r {
                        img.put_pixel(x as u32, y as u32, Rgb(if d <= (r - 3) * (r - 3) { [255; 3] } else { [0; 3] }));
                    }
                }
            }
        }
        assert!(darken(&mut img));
        for x in [20, 380] {
            assert_eq!(img.get_pixel(x, 251).0, [DARK as u8; 3], "at {x}");
        }
        assert_eq!(img.get_pixel(120, 251).0, [255; 3], "a bubble");
    }

    #[test]
    fn a_short_piece_of_gutter_in_line_with_the_rest_goes_dark() {
        let mut img = page(500);
        panel(&mut img, 30, 30, 370, 210);
        panel(&mut img, 30, 260, 370, 210);
        for (cx, r) in [(230i32, 40), (326, 40)] {
            for y in 250 - r..=250 + r {
                for x in cx - r..=cx + r {
                    let d = (x - cx) * (x - cx) + (y - 250) * (y - 250);
                    if d <= r * r {
                        img.put_pixel(x as u32, y as u32, Rgb(if d <= (r - 3) * (r - 3) { [255; 3] } else { [0; 3] }));
                    }
                }
            }
        }
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(278, 250).0, [DARK as u8; 3], "between the bubbles");
        assert_eq!(img.get_pixel(230, 250).0, [255; 3], "a bubble");
    }

    #[test]
    fn a_break_in_a_panels_line_does_not_let_the_dark_into_the_drawing() {
        let mut img = page(600);
        panel(&mut img, 40, 40, 320, 240);
        // White cloth in it, down to where the line is missing.
        let fold = |y: u32| (180.0 + 14.0 * (y as f32 / 7.0).sin()) as u32 + (280 - y) / 3;
        for y in 120..281 {
            let x = fold(y);
            block(&mut img, x, y, 40, 1, [255; 3]);
        }
        panel(&mut img, 40, 300, 320, 260);
        assert!(darken(&mut img));
        for y in [150, 200, 250] {
            assert_eq!(img.get_pixel(fold(y) + 20, y).0, [255; 3], "the cloth at {y}");
        }
        assert_eq!(img.get_pixel(200, 290).0, [DARK as u8; 3], "the gutter");
    }

    #[test]
    fn a_last_slice_of_gutter_at_the_edge_of_a_strip_goes_dark() {
        let mut img = page(1200);
        block(&mut img, 0, 4, W, 900, [70, 90, 150]);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(200, 1).0, [DARK as u8; 3], "the slice");
        assert_eq!(img.get_pixel(200, 1000).0, [DARK as u8; 3], "the gutter");
        assert_eq!(img.get_pixel(200, 500).0, [70, 90, 150]);
    }

    #[test]
    fn yellow_paper_is_paper() {
        let mut img = RgbImage::from_pixel(W, 400, Rgb([246, 236, 205]));
        block(&mut img, 40, 100, 320, 200, [40; 3]);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(5, 5).0, [DARK as u8; 3]);
    }

    #[test]
    fn a_gutter_shut_in_by_bubbles_goes_dark_with_words_in_it() {
        // The dark comes in from the narrow gutter below it only, and the words make its outline a rough one.
        let mut img = page(600);
        panel(&mut img, 30, 30, 340, 220);
        panel(&mut img, 30, 270, 163, 300);
        panel(&mut img, 206, 270, 164, 300);
        for cx in [90i32, 310] {
            for y in 220..=300i32 {
                for x in cx - 50..=cx + 50 {
                    let d = ((x - cx) as f32 / 50.0).powi(2) + ((y - 260) as f32 / 40.0).powi(2);
                    if d <= 1.0 {
                        img.put_pixel(x as u32, y as u32, Rgb(if d <= 0.88 { [255; 3] } else { [0; 3] }));
                    }
                }
            }
        }
        for x in (150..250).step_by(7) {
            block(&mut img, x, 256, 1, 8, [0; 3]);
            block(&mut img, x + 1, 256 + x % 5, 3, 1, [0; 3]);
        }
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(200, 400).0, [DARK as u8; 3], "the narrow gutter");
        for (x, y) in [(146, 260), (200, 253), (254, 260)] {
            assert_eq!(img.get_pixel(x, y).0, [DARK as u8; 3], "the gutter at {x}, {y}");
        }
        assert_eq!(img.get_pixel(90, 260).0, [255; 3], "a bubble");
    }

    #[test]
    fn a_gutter_between_spiky_bubbles_goes_dark_up_to_the_panel_above() {
        // The bubbles leave only a flat channel below them open. Their spikes are no reason to take the rest for a drawing.
        let mut img = RgbImage::from_pixel(900, 900, Rgb([255; 3]));
        panel(&mut img, 50, 60, 800, 300);
        panel(&mut img, 50, 520, 800, 330);
        for (cx, rx) in [(250.0f32, 150.0f32), (660.0, 120.0)] {
            for y in 300..500 {
                for x in 20..880 {
                    let (dx, dy) = ((x as f32 - cx) / rx, (y as f32 - 425.0) / 62.0);
                    let (d, spike) = (dx.hypot(dy), (dy.atan2(dx) * 50.0).sin().abs());
                    if d <= 1.0 {
                        img.put_pixel(x, y, Rgb([255; 3]));
                    } else if d <= 1.06 + 0.15 * spike {
                        img.put_pixel(x, y, Rgb([0; 3]));
                    }
                }
            }
        }
        assert!(darken(&mut img));
        for (x, y) in [(470, 510), (470, 430), (470, 365), (20, 700)] {
            assert_eq!(img.get_pixel(x, y).0, [DARK as u8; 3], "the gutter at {x}, {y}");
        }
        assert_eq!(img.get_pixel(250, 425).0, [255; 3], "a bubble");
    }

    #[test]
    fn speed_lines_beside_a_panel_leave_the_gutter_above_it_dark() {
        let mut img = page(2400);
        block(&mut img, 0, 0, W, 300, [70, 90, 150]);
        block(&mut img, 90, 700, 280, 600, [70, 90, 150]);
        for x in (4..90).step_by(8) {
            for y in 720..1300u32 {
                let shade = 255 - ((y - 720) / 4).min(110) as u8;
                block(&mut img, x, y, 3, 1, [shade; 3]);
            }
        }
        block(&mut img, 0, 1300, W, 300, [70, 90, 150]);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(200, 500).0, [DARK as u8; 3]);
    }

    /// Some letters of `h` pixels, 2 thick: E, L, H, O in turn.
    fn letters(img: &mut RgbImage, x: u32, y: u32, n: u32, h: u32, c: [u8; 3]) {
        let w = h * 3 / 4;
        for k in 0..n {
            let x = x + k * (w + 3);
            block(img, x, y, 2, h, c);
            match k % 4 {
                0 => [0, h / 2 - 1, h - 2].iter().for_each(|d| block(img, x, y + d, w, 2, c)),
                1 => block(img, x, y + h - 2, w, 2, c),
                2 => {
                    block(img, x, y + h / 2 - 1, w, 2, c);
                    block(img, x + w - 2, y, 2, h, c);
                }
                _ => {
                    [0, h - 2].iter().for_each(|d| block(img, x, y + d, w, 2, c));
                    block(img, x + w - 2, y, 2, h, c);
                }
            }
        }
    }

    /// A picture of soft light and dark spots, from `low` to `high`.
    fn spots(x: u32, y: u32, low: f32, high: f32) -> f32 {
        low + (high - low) * (0.5 + 0.25 * ((x as f32 / 9.0).sin() + (y as f32 / 7.0 + x as f32 / 23.0).cos()))
    }

    #[test]
    fn a_line_of_words_in_a_narrow_gutter_turns_light() {
        let mut img = page(400);
        block(&mut img, 20, 30, 360, 150, [60, 90, 120]);
        block(&mut img, 20, 200, 360, 170, [60, 90, 120]);
        letters(&mut img, 150, 185, 12, 10, [0; 3]);
        assert!(darken(&mut img));
        assert!(img.get_pixel(150, 190).0[0] > 180, "a letter: {:?}", img.get_pixel(150, 190));
        for x in 130..280 {
            let p = img.get_pixel(x, 183).0;
            assert!(p[0] < 60, "the gutter above it at {x}: {p:?}");
        }
    }

    #[test]
    fn rows_of_outlined_words_go_dark_in_between() {
        let mut img = page(300);
        for row in 0..12 {
            for word in 0..8 {
                let (x, y) = (22 + word * 45, 40 + row * 13);
                for k in 0..10 {
                    block(&mut img, x + k * 4, y + k % 2, 4, 6, [20 + 40 * (k % 3) as u8, 0, 0]);
                }
                letters(&mut img, x + 2, y + 1, 6, 4, [220, 40, 40]);
            }
        }
        assert!(darken(&mut img));
        for y in (49..52).chain(62..65) {
            assert!(img.get_pixel(180, y).0[0] < 60, "at {y}: {:?}", img.get_pixel(180, y));
        }
    }

    #[test]
    fn a_picture_without_a_frame_that_is_pale_here_and_there_stays_as_it_is() {
        let mut img = page(500);
        for y in 120..380 {
            for x in 40..360 {
                img.put_pixel(x, y, Rgb([spots(x, y, 30.0, 205.0) as u8; 3]));
            }
        }
        let before = img.clone();
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(10, 250).0, NIGHT);
        for y in 128..372 {
            for x in 48..352 {
                let (a, b) = (before.get_pixel(x, y).0[0], img.get_pixel(x, y).0[0]);
                assert!(a.abs_diff(b) < 40, "at {x},{y}: {a} -> {b}");
            }
        }
    }

    #[test]
    fn the_dark_goes_no_deeper_into_a_picture_than_its_white_fade() {
        // The last 30 rows fade to white.
        let mut img = page(500);
        for y in 100..380 {
            for x in 40..360 {
                let white = ((y as f32 - 350.0) / 30.0).clamp(0.0, 1.0);
                let v = spots(x, y, 30.0, 200.0);
                img.put_pixel(x, y, Rgb([(v + (255.0 - v) * white) as u8; 3]));
            }
        }
        let before = img.clone();
        assert!(darken(&mut img));
        for x in 60..340 {
            assert!(img.get_pixel(x, 378).0[0] < 90, "the end of the fade at {x}: {:?}", img.get_pixel(x, 378));
            for y in 110..330 {
                let (a, b) = (before.get_pixel(x, y).0[0], img.get_pixel(x, y).0[0]);
                assert!(a.abs_diff(b) < 40, "at {x},{y}: {a} -> {b}");
            }
        }
    }

    /// A bubble of thin rays around `cx`, `cy`, from `from` to `to` pixels away.
    fn rays(img: &mut RgbImage, cx: f32, cy: f32, from: f32, to: f32) {
        for k in 0..100 {
            let (sin, cos) = (k as f32 * std::f32::consts::TAU / 100.0).sin_cos();
            for step in 0..((to - from) * 2.0) as u32 {
                let d = from + step as f32 / 2.0;
                let wide = if d < (from + to) / 2.0 { 1 } else { 0 };
                for side in -wide..=wide {
                    let (x, y) = (cx + cos * d - sin * side as f32 * 0.7, cy + sin * d + cos * side as f32 * 0.7);
                    img.put_pixel(x as u32, y as u32, Rgb([0; 3]));
                }
            }
        }
    }

    #[test]
    fn a_bubble_of_rays_keeps_its_white_up_to_their_tips() {
        let mut img = page(600);
        rays(&mut img, 200.0, 300.0, 80.0, 115.0);
        letters(&mut img, 165, 295, 6, 12, [0; 3]);
        let before = img.clone();
        assert!(darken(&mut img));
        for y in 190..410u32 {
            for x in 90..310u32 {
                let d = (x as f32 - 200.0).hypot(y as f32 - 300.0);
                if d < 105.0 {
                    assert_eq!(before.get_pixel(x, y), img.get_pixel(x, y), "in the bubble at {x},{y}");
                } else if d > 125.0 {
                    assert_eq!(img.get_pixel(x, y).0, NIGHT, "outside at {x},{y}");
                }
            }
        }
    }

    #[test]
    fn no_white_runs_from_the_rays_of_a_bubble_to_the_panel_below() {
        let mut img = page(600);
        rays(&mut img, 200.0, 200.0, 80.0, 115.0);
        block(&mut img, 20, 322, 360, 200, [60, 90, 120]);
        block(&mut img, 20, 322, 360, 3, [0; 3]);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(200, 200).0, [255; 3], "the bubble");
        let white = (100..300).filter(|x| img.get_pixel(*x, 320).0[0] > 100).count();
        assert!(white == 0, "{white} white pixels along the panel");
    }
}
