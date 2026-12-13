// Fit in logical screen pixels; reserve space for window decorations.
pub fn fit(width: u32, height: u32, screen_w: f64, screen_h: f64) -> Result<(f64, f64, f64), String> {
    if width == 0 || height == 0 || !screen_w.is_finite() || !screen_h.is_finite() || screen_w <= 64.0 || screen_h <= 96.0 {
        return Err("Invalid monitor or viewport dimensions".into());
    }
    let scale = ((screen_w - 64.0) / width as f64).min((screen_h - 96.0) / height as f64).min(1.0);
    if scale < 0.25 { return Err("Screen too small for native preview; use workspace Fit instead".into()); }
    Ok((width as f64 * scale, height as f64 * scale, scale))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn no_upscale() { assert_eq!(fit(393,852,1920.0,1080.0).unwrap(),(393.0,852.0,1.0)); }
    #[test] fn tall_device() { let (w,h,z)=fit(820,1180,1366.0,768.0).unwrap(); assert!(h<=672.000001); assert!((w/z-820.0).abs()<1e-8); assert!((h/z-1180.0).abs()<1e-8); }
    #[test] fn wide_device() { let (w,_,z)=fit(2560,1440,1366.0,768.0).unwrap(); assert!(w<=1302.000001 && z<1.0); }
    #[test] fn invalid_screen() { assert!(fit(393,852,0.0,768.0).is_err()); assert!(fit(393,852,f64::NAN,768.0).is_err()); assert!(fit(0,852,1920.0,1080.0).is_err()); }
    #[test] fn tiny_screen() { assert!(fit(2560,1440,300.0,300.0).is_err()); }
}
