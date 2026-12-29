//! Maps and sets by hash. What the standard library has makes all its code anew for every type; here finding, growing and
//! filling gaps are one piece of code for all, as they only see hashes and places in a list. The hasher doesn't guard
//! against keys made to collide, which WebAssembly has no secret for anyway.
use std::borrow::Borrow;
use std::hash::{Hash, Hasher};

#[derive(Default)]
struct Quick(u64);
// The core is built small, so the few things that loops over all cells do by the million are told to be in line.
impl Hasher for Quick {
    #[inline(always)]
    fn finish(&self) -> u64 { self.0 ^ (self.0 >> 32) }
    fn write(&mut self, bytes: &[u8]) { for &b in bytes { self.write_u64(b.into()) } }
    #[inline(always)]
    fn write_u16(&mut self, n: u16) { self.write_u64(n.into()) }
    #[inline(always)]
    fn write_u32(&mut self, n: u32) { self.write_u64(n.into()) }
    #[inline(always)]
    fn write_u64(&mut self, n: u64) { self.0 = (self.0.rotate_left(5) ^ n).wrapping_mul(0x9E37_79B9_7F4A_7C15) }
}
#[inline(always)]
fn hash<Q: Hash + ?Sized>(key: &Q) -> u32 { let mut h = Quick::default(); key.hash(&mut h); h.finish() as u32 }

/// Where in a list the things with a hash are.
#[derive(Clone, Default)]
struct Index { /** Of each thing in the list. */ hashes: Vec<u32>, /** From `hash % len` on, up to the first 0: one more than a place in the list. */ slots: Vec<u32> }
impl Index {
    #[inline(always)]
    fn find(&self, hash: u32, is: impl Fn(usize) -> bool) -> Option<usize> {
        let (hashes, slots) = (self.hashes.as_slice(), self.slots.as_slice());
        if slots.is_empty() { return None }
        let mut at = hash as usize;
        loop {
            at &= slots.len() - 1;
            let i = (slots[at] as usize).wrapping_sub(1);
            if i == usize::MAX { return None }
            if hashes[i] == hash && is(i) { return Some(i) }
            at += 1;
        }
    }
    fn add(&mut self, hash: u32) {
        self.hashes.push(hash);
        let n = self.hashes.len();
        if n * 4 <= self.slots.len() * 3 { return self.put(n) }
        self.slots = vec![0; (self.slots.len() * 2).max(8)];
        for i in 1..=n { self.put(i) }
    }
    fn put(&mut self, entry: usize) {
        let (mask, mut at) = (self.slots.len() - 1, self.hashes[entry - 1] as usize);
        while self.slots[at & mask] != 0 { at += 1 }
        self.slots[at & mask] = entry as u32;
    }
    fn slot(&self, i: usize) -> usize {
        let (mask, mut at) = (self.slots.len() - 1, self.hashes[i] as usize);
        while self.slots[at & mask] != i as u32 + 1 { at += 1 }
        at & mask
    }
    /// The last in the list then takes place `i`.
    fn remove(&mut self, i: usize) {
        let last = self.slot(self.hashes.len() - 1);
        let (mask, mut gap) = (self.slots.len() - 1, self.slot(i));
        self.slots[last] = i as u32 + 1;
        let mut at = gap;
        // What comes after moves up, unless it would then be before where its search starts.
        loop {
            self.slots[gap] = 0;
            loop {
                at = (at + 1) & mask;
                let entry = self.slots[at] as usize;
                if entry == 0 { self.hashes.swap_remove(i); return }
                // Until the end `i` still has its own hash, and what is said to be there is the last one.
                let from = if entry == i + 1 { self.hashes[self.hashes.len() - 1] } else { self.hashes[entry - 1] } as usize & mask;
                if at.wrapping_sub(from) & mask >= at.wrapping_sub(gap) & mask { break }
            }
            self.slots[gap] = self.slots[at];
            gap = at;
        }
    }
}

#[derive(Clone)]
pub struct HashMap<K, V> { index: Index, list: Vec<(K, V)> }
impl<K, V> Default for HashMap<K, V> { fn default() -> Self { HashMap { index: Index::default(), list: vec![] } } }
impl<K, V> HashMap<K, V> {
    pub fn iter(&self) -> impl Iterator<Item = (&K, &V)> { self.list.iter().map(|x| (&x.0, &x.1)) }
    pub fn keys(&self) -> impl Iterator<Item = &K> { self.list.iter().map(|x| &x.0) }
    pub fn values(&self) -> impl Iterator<Item = &V> { self.list.iter().map(|x| &x.1) }
    pub fn len(&self) -> usize { self.list.len() }
    pub fn is_empty(&self) -> bool { self.list.is_empty() }
    pub fn clear(&mut self) { self.index.hashes.clear(); self.index.slots.fill(0); self.list.clear() }
}
impl<K: Hash + Eq, V> HashMap<K, V> {
    #[inline(always)]
    fn find<Q: Hash + Eq + ?Sized>(&self, key: &Q) -> Option<usize> where K: Borrow<Q> {
        let list = self.list.as_slice();
        self.index.find(hash(key), |i| list[i].0.borrow() == key)
    }
    #[inline(always)]
    pub fn get<Q: Hash + Eq + ?Sized>(&self, key: &Q) -> Option<&V> where K: Borrow<Q> { self.find(key).map(|i| &self.list.as_slice()[i].1) }
    pub fn get_mut<Q: Hash + Eq + ?Sized>(&mut self, key: &Q) -> Option<&mut V> where K: Borrow<Q> { self.find(key).map(|i| &mut self.list[i].1) }
    pub fn contains_key<Q: Hash + Eq + ?Sized>(&self, key: &Q) -> bool where K: Borrow<Q> { self.find(key).is_some() }
    /// What is there for a key, which is made if nothing is.
    pub fn at(&mut self, key: K, make: impl FnOnce() -> V) -> &mut V {
        let i = self.find(&key).unwrap_or_else(|| { self.index.add(hash(&key)); self.list.push((key, make())); self.list.len() - 1 });
        &mut self.list[i].1
    }
    pub fn insert(&mut self, key: K, value: V) -> Option<V> {
        let mut value = Some(value);
        let v = self.at(key, || value.take().unwrap());
        value.map(|new| std::mem::replace(v, new))
    }
    pub fn remove<Q: Hash + Eq + ?Sized>(&mut self, key: &Q) -> Option<V> where K: Borrow<Q> {
        let i = self.find(key)?;
        self.index.remove(i);
        Some(self.list.swap_remove(i).1)
    }
}
impl<K, V> IntoIterator for HashMap<K, V> { type Item = (K, V); type IntoIter = std::vec::IntoIter<(K, V)>; fn into_iter(self) -> Self::IntoIter { self.list.into_iter() } }
impl<K: Hash + Eq, V> FromIterator<(K, V)> for HashMap<K, V> {
    fn from_iter<I: IntoIterator<Item = (K, V)>>(all: I) -> Self { let mut out = Self::default(); for (k, v) in all { out.insert(k, v); } out }
}
impl<K: Hash + Eq + Borrow<Q>, V, Q: Hash + Eq + ?Sized> std::ops::Index<&Q> for HashMap<K, V> { type Output = V; fn index(&self, key: &Q) -> &V { self.get(key).unwrap() } }

#[derive(Clone)]
pub struct HashSet<K>(HashMap<K, ()>);
impl<K> Default for HashSet<K> { fn default() -> Self { HashSet(HashMap::default()) } }
impl<K> HashSet<K> {
    pub fn iter(&self) -> impl Iterator<Item = &K> { self.0.keys() } pub fn is_empty(&self) -> bool { self.0.is_empty() } pub fn clear(&mut self) { self.0.clear() } }
impl<K: Hash + Eq> HashSet<K> {
    /// Whether it wasn't there yet.
    pub fn insert(&mut self, key: K) -> bool { self.0.insert(key, ()).is_none() }
    pub fn contains<Q: Hash + Eq + ?Sized>(&self, key: &Q) -> bool where K: Borrow<Q> { self.0.contains_key(key) }
    pub fn remove<Q: Hash + Eq + ?Sized>(&mut self, key: &Q) -> bool where K: Borrow<Q> { self.0.remove(key).is_some() }
}
impl<K: Hash + Eq> FromIterator<K> for HashSet<K> { fn from_iter<I: IntoIterator<Item = K>>(all: I) -> Self { HashSet(all.into_iter().map(|k| (k, ())).collect()) } }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn as_the_standard_maps() {
        let mut seed = 3u64;
        let mut roll = |n: u64| { seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407); (seed >> 33) % n };
        for round in 0..300 {
            // Few hashes too, so that many are after one another and go around the end.
            #[derive(Clone, Copy, PartialEq, Eq, Debug, PartialOrd, Ord)]
            struct Key(u32, u32);
            impl Hash for Key { fn hash<H: Hasher>(&self, h: &mut H) { h.write_u32(self.0 % self.1) } }
            let (few, most) = (1 + roll(40) as u32, 1 + roll(200));
            let mut mine: HashMap<Key, u64> = HashMap::default();
            let mut std = std::collections::BTreeMap::new();
            for _ in 0..600 {
                let k = Key(roll(most) as u32, if round % 2 == 0 { few } else { 1 << 30 });
                match roll(4) {
                    0 | 1 => { let v = roll(1 << 30); assert_eq!(mine.insert(k, v), std.insert(k, v)); }
                    2 => assert_eq!(mine.remove(&k), std.remove(&k)),
                    _ => assert_eq!(mine.get(&k), std.get(&k)),
                }
                assert_eq!(mine.len(), std.len());
            }
            for k in 0..most as u32 { let k = Key(k, if round % 2 == 0 { few } else { 1 << 30 }); assert_eq!(mine.get(&k), std.get(&k)); }
            let mut all: Vec<_> = mine.into_iter().collect();
            all.sort();
            assert_eq!(all, std.into_iter().collect::<Vec<_>>());
        }
    }
}
