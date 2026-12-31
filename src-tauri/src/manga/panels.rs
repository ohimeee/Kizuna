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
    let top = (210..256).max_by_key(|v| around(*v)).unwrap_or(255);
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
    let papery = mean[0] + 3 >= mean[1] && mean[1] + 3 >= mean[2] && mean[0] - mean[2].min(mean[0]) < 40;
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
    // White with some room around it: a hairline break in a bubble's outline doesn't let it in.
    let room = (w / 350).clamp(1, 5);
    let mut gap = {
        let white: Vec<bool> = lo.iter().map(|v| *v >= level).collect();
        let open = spread(&white, w, h, room, true);
        let Some(mut gap) = gutters(img, &open, &lo, w, h, room) else { return false };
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
        gap
    };
    cut_off(&mut gap, &lo, level, w, h);

    let rim = rim_of(&gap, &lo, level, w, h);
    let mut turned = lettering(img, &mut gap, &rim, &lo, level, w, h);
    let slabs = torn(&gap, &turned, &lo, level, w, h);
    for slab in &slabs {
        slab.pixels(w, h, |i, _| {
            // Its words are as they were; the white comes back below.
            if !gap[i] {
                turned[i] = LEFT;
            }
        });
    }
    let halo = halo(img, &gap, &turned, w, h);
    let fade = fade(&gap, &rim, &lo, level, w, h);
    drop(lo);

    // As it would be on pure white paper.
    let clean = |p: [u8; 3]| [0, 1, 2].map(|c| if paper[c] == 255 { f32::from(p[c]) } else { (f32::from(p[c]) * 255.0 / f32::from(paper[c])).min(255.0) });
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
    for (at, share) in fade {
        let i = at as usize;
        if !gap[i] && turned[i] <= LOOSE {
            let p = img.get_pixel_mut((i % w) as u32, (i / w) as u32);
            // Only the white in the colour goes, so the hue stays.
            let white = share * f32::from(darkest(p.0)) * (255.0 - DARK) / 255.0;
            p.0 = p.0.map(|c| (f32::from(c) - white) as u8);
        }
    }
    // Page white that stays white, blended with the dark at the soft edge. Worked out while it's still there.
    let mut stays: Vec<(usize, [u8; 3])> = Vec::new();
    let mut keep = |i: usize, cover: f32| {
        if gap[i] {
            let p = img.get_pixel((i % w) as u32, (i / w) as u32).0;
            stays.push((i, p.map(|c| (DARK + (f32::from(c) - DARK) * cover) as u8)));
        }
    };
    halo.into_iter().for_each(|(i, cover)| keep(i, cover));
    slabs.iter().for_each(|slab| slab.pixels(w, h, &mut keep));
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

/// The areas of `open` that are gutters, or None when the page has none.
fn gutters(img: &RgbImage, open: &[bool], lo: &[u8], w: usize, h: usize, room: usize) -> Option<Vec<bool>> {
    #[derive(Clone, Copy, Default)]
    struct Area {
        /// Rows where it touches the left and the right side of the page.
        sides: [Side; 2],
        sharp: u32,
        soft: u32,
        /// The same above and below it, but by how bright it looks: a blue glow has dark channels too.
        edges: u32,
        glows: u32,
    }
    let mut areas = Groups::new(|i| open[i], w, h, false);
    let (of, count) = areas.numbered();
    let mut stats = vec![Area::default(); count];
    let far = room + 4;
    // Something clearly darker close by, in any direction (panel lines are often a little slanted).
    let line_near = |x: usize, y: usize| {
        (y.saturating_sub(far)..(y + far + 1).min(h)).any(|ny| lo[ny * w + x.saturating_sub(far)..ny * w + (x + far + 1).min(w)].iter().any(|v| *v < 190))
    };
    for (run, area) in areas.runs.iter().zip(&of) {
        let (y, x0, x1) = (run.y as usize, run.x0 as usize, run.x1 as usize);
        let s = &mut stats[*area as usize];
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
    let tall = (w / 60).max(6) as u32;
    let is_gap: Vec<bool> = stats
        .iter_mut()
        .map(|s| {
            s.sides.iter_mut().for_each(|side| side.finish(w));
            let [left, right] = s.sides;
            let across = left.rows.min(right.rows) >= tall;
            // A margin is long, the end of a gutter is flat. Anything smaller is a patch of a picture.
            let shaped = |side: Side| side.rows as usize * 8 >= w || side.area >= 3 * u64::from(side.rows).pow(2);
            let margin = |side: Side| side.rows >= tall && side.straight * 2 >= side.rows && shaped(side);
            // A streak of light across a picture glows on both sides.
            let light = s.glows > (s.edges + s.glows) * 3 / 4;
            (across && !light || margin(left) || margin(right)) && s.soft * 5 <= (s.sharp + s.soft) * 2
        })
        .collect();
    if !is_gap.contains(&true) {
        return None;
    }
    let mut gap = vec![false; w * h];
    for (r, area) in areas.runs.iter().zip(&of) {
        if is_gap[*area as usize] {
            gap[r.y as usize * w + r.x0 as usize..=r.y as usize * w + r.x1 as usize].fill(true);
        }
    }
    Some(gap)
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
fn cut_off(gap: &mut [bool], lo: &[u8], level: u8, w: usize, h: usize) {
    let mut left = Groups::new(|i| lo[i] >= level && !gap[i], w, h, false);
    let (of, count) = left.numbered();
    let mut boxes = vec![(u32::MAX, 0u32, u32::MAX, 0u32, 0u32); count];
    for (r, piece) in left.runs.iter().zip(&of) {
        let b = &mut boxes[*piece as usize];
        *b = (b.0.min(r.x0), b.1.max(r.x1), b.2.min(r.y), b.3.max(r.y), b.4 + r.x1 - r.x0 + 1);
    }
    let (thick, long) = (w / 12, (w / 12).max(24));
    let is_piece: Vec<bool> = boxes
        .iter()
        .map(|&(x0, x1, y0, y1, area)| {
            let (bw, bh, area) = ((x1 + 1 - x0) as usize, (y1 + 1 - y0) as usize, area as usize);
            if bw.max(bh) < long || area < bw.max(bh) * 2 || area * 2 > (bw + bh) * thick * 3 {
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
    for i in 0..w * h {
        if !gap[i] && lo[i] < level && beside(i, w, h).any(|j| gap[j]) {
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

/// Where the white fades into a picture with no line between them, the dark fades in as well, or it
/// would end in a ragged step. Gives each pixel's share of dark.
fn fade(gap: &[bool], rim: &[Edge], lo: &[u8], level: u8, w: usize, h: usize) -> Vec<(u32, f32)> {
    // Far enough to look soft, not so far that it eats a pale sky.
    let deep = (w / 16).max(8) as f32;
    let mut out: Vec<(u32, f32)> = Vec::new();
    let mut seen = vec![false; w * h];
    let soft = |e: &&Edge| e.line >= level.saturating_sub(14) && !gap[e.at as usize];
    for e in rim.iter().filter(soft) {
        seen[e.at as usize] = true;
        out.push((e.at, f32::from(e.depth)));
    }
    let mut next = 0;
    while next < out.len() {
        let (at, depth) = out[next];
        let v = lo[at as usize];
        if depth + 1.0 < deep {
            for j in beside(at as usize, w, h) {
                if !gap[j] && lo[j] < level && lo[j] <= v.saturating_add(4) && lo[j] + 14 >= v && !seen[j] {
                    seen[j] = true;
                    out.push((j as u32, depth + 1.0));
                }
            }
        }
        next += 1;
    }
    for (_, s) in &mut out {
        *s = 1.0 - *s / deep;
    }
    out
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

/// A piece of the page left as it was: a box with round corners.
struct Slab {
    x0: f32,
    x1: f32,
    y0: f32,
    y1: f32,
    round: f32,
}

impl Slab {
    /// How far a point is inside; below 0 it's outside.
    fn depth(&self, x: f32, y: f32) -> f32 {
        let (dx, dy) = ((x - self.x0).min(self.x1 - x), (y - self.y0).min(self.y1 - y));
        if dx < self.round && dy < self.round { self.round - (self.round - dx).hypot(self.round - dy) } else { dx.min(dy) }
    }

    /// Calls `each` with every pixel in it and how much of that pixel is covered.
    fn pixels(&self, w: usize, h: usize, mut each: impl FnMut(usize, f32)) {
        for y in self.y0.max(0.0) as usize..(self.y1.max(0.0) as usize + 1).min(h) {
            for x in self.x0.max(0.0) as usize..(self.x1.max(0.0) as usize + 1).min(w) {
                let cover = (self.depth(x as f32, y as f32) + 0.5).clamp(0.0, 1.0);
                if cover > 0.0 {
                    each(y * w + x, cover);
                }
            }
        }
    }
}

/// Words and title logos that the edge of a gap runs through, where the white has no line around it. Half
/// dark they can't be read, so all of the text stays on its own white.
fn torn(gap: &[bool], turned: &[u8], lo: &[u8], level: u8, w: usize, h: usize) -> Vec<Slab> {
    // Where dark and white meet with nothing in between.
    let mut seam = vec![false; w * h];
    let mut any = false;
    for i in (0..w * h).filter(|&i| !gap[i] && turned[i] <= LOOSE && lo[i] >= level) {
        if beside(i, w, h).any(|j| gap[j]) {
            any = true;
            let (x, y) = (i % w, i / w);
            for ny in y.saturating_sub(3)..(y + 4).min(h) {
                seam[ny * w + x.saturating_sub(3)..ny * w + (x + 4).min(w)].fill(true);
            }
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
    // Boxes around what is cut through, with the margin each gets and how round it may be.
    type Bounds = (u32, u32, u32, u32);
    let mut boxes: Vec<(Bounds, f32, f32)> = Vec::new();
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
            boxes.push((b, w as f32 / 60.0, w as f32 / 40.0));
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
        boxes.push((around, (heights[heights.len() / 2] as f32 * 0.6).clamp(w as f32 / 120.0, w as f32 / 40.0), f32::MAX));
    }
    boxes.sort_unstable_by_key(|b| b.0);
    let meet = |b: Bounds, k: &Ink, pad: u32| k.x0 <= b.1 + pad && b.0 <= k.x1 + pad && k.y0 <= b.3 + pad && b.2 <= k.y1 + pad;
    let mut slabs = Vec::new();
    // And around all that these boxes touch: a bubble's outline of single rays is found in pieces.
    while let Some((mut around, pad, roundest)) = boxes.pop() {
        loop {
            let more = seen.iter().filter(|k| meet(around, k, pad as u32)).fold(around, join);
            if more == around || !fits(more) {
                break;
            }
            around = more;
        }
        boxes.retain(|(b, ..)| !(b.0 >= around.0 && b.1 <= around.1 && b.2 >= around.2 && b.3 <= around.3));
        let mut slab = Slab { x0: around.0 as f32 - pad, x1: around.1 as f32 + pad, y0: around.2 as f32 - pad, y1: around.3 as f32 + pad, round: 0.0 };
        // As round as fits around the words: a round bubble gets round corners, a line of text hardly.
        let inks: Vec<&Ink> = seen.iter().filter(|k| meet(around, k, 0)).collect();
        let most = ((slab.x1 - slab.x0).min(slab.y1 - slab.y0) / 2.0).min(roundest);
        for step in 1..=20 {
            let tight = Slab { round: most * step as f32 / 20.0, ..slab };
            let holds = |k: &&Ink| [(k.x0, k.y0), (k.x0, k.y1), (k.x1, k.y0), (k.x1, k.y1)].iter().all(|c| tight.depth(c.0 as f32, c.1 as f32) >= pad * 0.6);
            if !inks.iter().all(holds) {
                break;
            }
            slab = tight;
        }
        slabs.push(slab);
    }
    slabs
}

/// Black lettering that hangs out over the edge of a panel. It's one with the picture, so it can't turn
/// light, and black on the dark it would be gone: it keeps a narrow edge of the page's white, as such
/// lettering often has inside a picture anyway. Gives how much of it each pixel keeps.
fn halo(img: &RgbImage, gap: &[bool], turned: &[u8], w: usize, h: usize) -> Vec<(usize, f32)> {
    let mut out = Vec::new();
    // What sticks out is what is too narrow for a panel. Found on a quarter of the size, that's enough.
    let (qw, qh) = (w.div_ceil(4), h.div_ceil(4));
    let mut art = vec![false; qw * qh];
    for (y, row) in gap.chunks_exact(w).enumerate() {
        for (a, four) in art[y / 4 * qw..].iter_mut().zip(row.chunks(4)) {
            *a |= four.contains(&false);
        }
    }
    let half = (w / 56).max(2);
    let panels = spread(&spread(&art, qw, qh, half, true), qw, qh, half + 1, false);
    drop(art);
    let mut parts = Groups::new(|i| !gap[i] && turned[i] <= LOOSE && !panels[i / w / 4 * qw + i % w / 4], w, h, true);
    let (of, count) = parts.numbered();
    // Per part: its size, how much of it is black, how much light, how much of its edge is on the gap, and its
    // first and last row.
    let mut seen = vec![[0, 0, 0, 0, u32::MAX, 0]; count];
    for (r, part) in parts.runs.iter().zip(&of) {
        let p = &mut seen[*part as usize];
        p[0] += r.x1 - r.x0 + 1;
        (p[4], p[5]) = (p[4].min(r.y), p[5].max(r.y));
    }
    let wide = w as u32;
    let sized = |p: &[u32; 6]| p[0] * 900 > wide * wide && (p[5] - p[4]) * 25 > wide && (p[5] - p[4]) * 5 < wide * 3;
    for (r, part) in parts.runs.iter().zip(&of) {
        let p = &mut seen[*part as usize];
        if !sized(p) {
            continue;
        }
        for x in r.x0..=r.x1 {
            let c = img.get_pixel(x, r.y).0;
            p[1] += u32::from(c[0].max(c[1]).max(c[2]) < 150);
            p[2] += u32::from(darkest(c) > 200);
            p[3] += beside(r.y as usize * w + x as usize, w, h).filter(|j| gap[*j]).count() as u32;
        }
    }
    let is_text = |p: &[u32; 6]| {
        let [area, black, light, edge, ..] = *p;
        // Strokes: a long edge for their size, unlike a corner of a panel or a head of hair. But thicker
        // than the lines of a drawing, and not the black side of a scan.
        sized(p) && black * 20 > area * 13 && light * 10 < area * 3 && u64::from(edge) * u64::from(edge) > 40 * u64::from(area) && area * 400 > edge * wide
    };
    let mut rim: Vec<usize> = Vec::new();
    let mut taken = vec![false; if seen.iter().any(is_text) { w * h } else { 0 }];
    for (r, _) in parts.runs.iter().zip(&of).filter(|(_, part)| is_text(&seen[**part as usize])) {
        for i in r.y as usize * w + r.x0 as usize..=r.y as usize * w + r.x1 as usize {
            for j in beside(i, w, h) {
                if gap[j] && !taken[j] {
                    taken[j] = true;
                    rim.push(j);
                }
            }
        }
    }
    let thick = (w / 180).max(3);
    for step in 0..=thick {
        let mut next = Vec::new();
        for i in rim {
            out.push((i, if step == thick { 0.4 } else { 0.9 }));
            // Straight and slanted steps in turn: about as wide in every direction.
            let (x, y) = (i % w, i / w);
            let slanted = [(x > 0 && y > 0).then(|| i - w - 1), (x + 1 < w && y > 0).then(|| i - w + 1), (x > 0 && y + 1 < h).then(|| i + w - 1), (x + 1 < w && y + 1 < h).then(|| i + w + 1)];
            for j in beside(i, w, h).chain(slanted.into_iter().flatten().filter(|_| step % 2 == 1)) {
                if gap[j] && !taken[j] {
                    taken[j] = true;
                    next.push(j);
                }
            }
        }
        rim = next;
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
        assert_eq!(img.get_pixel(5, 5).0, [17; 3]);
        assert_eq!(img.get_pixel(200, 400).0, [17; 3]);
        assert_eq!(img.get_pixel(200, 250).0, [180, 60, 40]);
        assert_eq!(img.get_pixel(130, 180).0, [255; 3], "white in the art stays");
    }

    #[test]
    fn a_bubble_in_the_gap_keeps_its_white_and_its_words() {
        let mut img = page(500);
        ring(&mut img, 200, 250, 120, 5);
        block(&mut img, 180, 240, 40, 10, [0; 3]); // words
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(20, 250).0, [17; 3]);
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
        assert_eq!(img.get_pixel(120, 120).0, [17; 3], "inside the letter");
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
        assert_eq!(img.get_pixel(200, 50).0, [17; 3], "the gap above");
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
        assert_eq!(img.get_pixel(300, 100).0, [17; 3]);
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
        assert_eq!(img.get_pixel(200, 290).0, [17; 3], "between them");
        assert_eq!(img.get_pixel(90, 290).0, [255; 3], "a bubble");
    }

    #[test]
    fn yellowed_paper_is_page_white_but_a_pale_sky_is_not() {
        let mut img = RgbImage::from_pixel(W, 400, Rgb([248, 240, 226]));
        block(&mut img, 40, 100, 320, 200, [40; 3]);
        block(&mut img, 100, 40, 6, 20, [30; 3]);
        assert!(darken(&mut img));
        assert_eq!(img.get_pixel(5, 5).0, [17; 3]);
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
        assert_eq!(img.get_pixel(200, 200).0, [17; 3]);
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
        assert_eq!(img.get_pixel(20, 60).0, [17; 3]);
        assert_eq!(img.get_pixel(107, 130).0, [0; 3], "the letter is as it was");
        assert!(img.get_pixel(98, 130).0[0] > 180, "{:?}", img.get_pixel(98, 130));
        assert_eq!(img.get_pixel(85, 130).0, [17; 3], "but not far around it");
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
        assert!(img.pixels().all(|p| p.0 == [17; 3]));
    }
}
