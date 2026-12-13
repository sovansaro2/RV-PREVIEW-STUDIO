use std::{fs::OpenOptions, io::Write, path::Path};
use tauri::{Manager, WebviewWindow};

fn crop_rect(x:i64,y:i64,w:u32,h:u32,iw:u32,ih:u32)->Result<(u32,u32,u32,u32),String>{
    if x<0 || y<0 || w==0 || h==0 || x+w as i64>iw as i64 || y+h as i64>ih as i64 {return Err("Capture geometry does not match the preview. Restore the window and retry.".into());}
    Ok((x as u32,y as u32,w,h))
}
// A completely black frame can be transient during native compositor updates.
// A genuinely black page remains valid: retry is bounded, never rejected by color.
fn is_black_frame(frame:&image::RgbaImage)->bool {
    !frame.is_empty() && frame.pixels().all(|p| p[0]==0 && p[1]==0 && p[2]==0)
}
// The same bounded retry policy is used by production capture and deterministic tests.
fn capture_with_retry<F, W>(mut capture:F, mut wait:W)->Result<image::RgbaImage,String>
where F:FnMut()->Result<image::RgbaImage,String>, W:FnMut() {
    for attempt in 0..3 {
        let frame=capture()?;
        if !is_black_frame(&frame) || attempt==2 {return Ok(frame);}
        wait();
    }
    unreachable!("bounded capture loop always returns")
}
// Output paths are explicitly selected by the user; no fixed output sandbox.
fn validate_png_path(dest: &Path) -> Result<(), String> {
    if !dest.is_absolute() || !dest.extension().and_then(|s|s.to_str()).is_some_and(|s|s.eq_ignore_ascii_case("png")) {
        return Err("Choose an absolute PNG filename.".into());
    }
    if dest.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err("Choose a PNG path without parent-directory segments.".into());
    }
    #[cfg(windows)]
    {
        if dest.components().any(|c| match c {
            std::path::Component::Normal(s) => s.to_string_lossy().contains(':'),
            _ => false,
        }) { return Err("Alternate data stream paths are not supported.".into()); }
        if let Some(std::path::Component::Prefix(prefix)) = dest.components().next() {
            if matches!(prefix.kind(), std::path::Prefix::DeviceNS(_) | std::path::Prefix::Verbatim(_)) {
                return Err("Device namespace paths are not supported.".into());
            }
        }
    }
    Ok(())
}
#[tauri::command]
pub async fn capture_preview_png(app:tauri::AppHandle, window:WebviewWindow, device:String, path:String)->Result<String,String>{
    if window.label()!="main" {return Err("Only the main window can capture previews.".into());}
    let label=match device.as_str(){"Mobile"=>"preview-mobile","Tablet"=>"preview-tablet","Desktop"=>"preview-desktop",_=>return Err("Unknown device".into())};
    let preview=app.get_webview_window(label).ok_or("Open the selected Native Preview first.")?;
    if preview.is_minimized().map_err(|e|e.to_string())? {return Err("Restore the preview before capturing.".into());}
    if !preview.is_visible().map_err(|e|e.to_string())? {return Err("Preview is not visible.".into());}
    let title=preview.title().map_err(|e|e.to_string())?;
    let pos=preview.inner_position().map_err(|e|e.to_string())?;
    let size=preview.inner_size().map_err(|e|e.to_string())?;
    let outer=preview.outer_position().map_err(|e|e.to_string())?;
    let outer_size=preview.outer_size().map_err(|e|e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let dest=Path::new(&path);
        validate_png_path(dest)?;
        let mut matches=xcap::Window::all().map_err(|e|e.to_string())?.into_iter().filter(|w|w.pid().ok()==Some(std::process::id()) && w.title().ok().as_deref()==Some(title.as_str()));
        let target=matches.next().ok_or("Native preview capture unavailable. On macOS check Screen Recording permission.")?;
        if matches.next().is_some(){return Err("Preview window identity is ambiguous.".into());}
        if target.is_minimized().map_err(|e|e.to_string())? {return Err("Restore the preview first.".into());}
        let tx=target.x().map_err(|e|e.to_string())?;
        let ty=target.y().map_err(|e|e.to_string())?;
        let crop=capture_with_retry(|| {
        let image=target.capture_image().map_err(|e|format!("Capture failed: {e}"))?;
        #[cfg(target_os="windows")]
        let (x,y)=(pos.x as i64-tx as i64,pos.y as i64-ty as i64);
        #[cfg(not(target_os="windows"))]
        let (x,y)={
            if image.width().abs_diff(outer_size.width)>2 || image.height().abs_diff(outer_size.height)>2 {return Err("Capture scale differs from native window geometry; screenshot not saved.".into());}
            (pos.x as i64-outer.x as i64,pos.y as i64-outer.y as i64)
        };
        #[cfg(target_os="windows")]
        { let _=(outer,outer_size); if image.width()!=target.width().map_err(|e|e.to_string())? || image.height()!=target.height().map_err(|e|e.to_string())? {return Err("Capture scale differs from window bounds.".into());} }
        #[cfg(not(target_os="windows"))]
        let _=(tx,ty);
        let (x,y,w,h)=crop_rect(x,y,size.width,size.height,image.width(),image.height())?;
        let frame=image::imageops::crop_imm(&image,x,y,w,h).to_image();
        Ok(frame)
        }, || std::thread::sleep(std::time::Duration::from_millis(150)))?;
        let (w,h)=crop.dimensions();
        let mut bytes=std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(crop).write_to(&mut bytes,image::ImageFormat::Png).map_err(|e|e.to_string())?;
        let mut file=OpenOptions::new().write(true).create_new(true).open(dest).map_err(|e|format!("Cannot save PNG (choose a new filename): {e}"))?;
        if let Err(e)=file.write_all(bytes.get_ref()){drop(file);let _=std::fs::remove_file(dest);return Err(e.to_string());}
        Ok(format!("PNG saved · {w} × {h} pixels"))
    }).await.map_err(|e|e.to_string())?
}
#[cfg(test)] mod tests {use super::*;
#[test] fn png_path_validation(){
    let root=std::env::temp_dir();
    assert!(validate_png_path(&root.join("រូបភាព.PNG")).is_ok());
    assert!(validate_png_path(Path::new("relative.png")).is_err());
    assert!(validate_png_path(&root.join("image.jpg")).is_err());
    assert!(validate_png_path(&root.join("folder").join("..").join("image.png")).is_err());
    #[cfg(windows)] {
        assert!(validate_png_path(&root.join("file.txt:stream.png")).is_err());
    }
}

#[test] fn black_frame_detection(){
    let mut frame=image::RgbaImage::from_pixel(2,2,image::Rgba([0,0,0,255]));
    assert!(is_black_frame(&frame));
    frame.put_pixel(1,1,image::Rgba([0,0,1,255]));
    assert!(!is_black_frame(&frame));
    assert!(!is_black_frame(&image::RgbaImage::new(0,0)));
}
#[test] fn retry_recovers_black_frame(){
    let mut calls=0; let mut waits=0;
    let frame=capture_with_retry(|| {calls+=1; Ok(image::RgbaImage::from_pixel(2,2,image::Rgba(if calls==1 {[0,0,0,255]} else {[36,104,172,255]})))}, || waits+=1).unwrap();
    assert_eq!((calls,waits),(2,1)); assert!(!is_black_frame(&frame));
}
#[test] fn retry_preserves_black_page(){
    let mut calls=0; let mut waits=0;
    let frame=capture_with_retry(|| {calls+=1; Ok(image::RgbaImage::from_pixel(2,2,image::Rgba([0,0,0,255])))}, || waits+=1).unwrap();
    assert_eq!((calls,waits),(3,2)); assert!(is_black_frame(&frame));
}
#[test] fn retry_skips_healthy_frame(){
    let mut calls=0; let mut waits=0;
    let frame=capture_with_retry(|| {calls+=1; Ok(image::RgbaImage::from_pixel(2,2,image::Rgba([36,104,172,255])))}, || waits+=1).unwrap();
    assert_eq!((calls,waits),(1,0)); assert!(!is_black_frame(&frame));
}
#[test] fn retry_propagates_capture_error(){
    let mut calls=0; let mut waits=0;
    let result=capture_with_retry(|| {calls+=1; Err("capture unavailable".into())}, || waits+=1);
    assert_eq!((calls,waits),(1,0)); assert_eq!(result.unwrap_err(),"capture unavailable");
}
#[test] fn client_crop(){assert_eq!(crop_rect(8,31,393,852,409,891).unwrap(),(8,31,393,852));}
#[test] fn reject_outside(){assert!(crop_rect(-1,0,10,10,20,20).is_err());assert!(crop_rect(0,12,10,10,20,20).is_err());}
#[test] fn reject_empty(){assert!(crop_rect(0,0,0,10,20,20).is_err());}
}
