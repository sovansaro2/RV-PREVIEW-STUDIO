// Desktop receives two thirds; mobile receives the remainder. Physical pixels.
pub fn slots(width: u32) -> Result<(u32,u32),String> {
    if width < 600 { return Err("Screen too small for native split; use individual preview windows".into()); }
    let left = width - width / 3;
    Ok((left,width-left))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn standard_screen(){ assert_eq!(slots(1920).unwrap(),(1280,640)); }
    #[test] fn odd_width(){ let (l,r)=slots(1367).unwrap(); assert_eq!(l+r,1367); assert!(l>r); }
    #[test] fn small_screen(){ assert!(slots(599).is_err()); }
}
