// video-vision: reads on-screen text and faces in a folder of video frames with Apple's Vision
// framework, on the machine, with nothing sent anywhere. Frames are named v_<milliseconds>.jpg;
// the output is one JSON array on stdout, one entry per frame, with boxes from 0 to 1 measured
// from the top left. Optional: the pipeline skips this step when the binary is missing.
import Foundation
import Vision
import ImageIO

struct TextBox: Encodable { let s: String; let c: Float; let x: Double; let y: Double; let w: Double; let h: Double }
struct FaceBox: Encodable { let x: Double; let y: Double; let w: Double; let h: Double; let yaw: Double?; let pitch: Double?; let roll: Double? }
struct Frame: Encodable { let t: Double; let text: [TextBox]; let faces: [FaceBox] }

func box(_ r: CGRect) -> (Double, Double, Double, Double) {
  // Vision's origin is the bottom left; flip to the top left like every other tool.
  (Double(r.minX), Double(1 - r.maxY), Double(r.width), Double(r.height))
}

let args = CommandLine.arguments
guard args.count == 2 else {
  FileHandle.standardError.write("usage: video-vision <frames dir>\n".data(using: .utf8)!)
  exit(2)
}
let dir = URL(fileURLWithPath: args[1])
let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
let frames = files
  .filter { $0.lastPathComponent.hasPrefix("v_") && $0.pathExtension == "jpg" }
  .compactMap { url -> (Double, URL)? in
    let ms = url.deletingPathExtension().lastPathComponent.dropFirst(2)
    guard let v = Double(ms) else { return nil }
    return (v / 1000, url)
  }
  .sorted { $0.0 < $1.0 }

// Read every frame: text lines with their confidence, and face boxes with head pose.
var out: [Frame] = []
for (t, url) in frames {
  guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
        let image = CGImageSourceCreateImageAtIndex(src, 0, nil) else { continue }
  let text = VNRecognizeTextRequest()
  text.recognitionLevel = .accurate
  text.usesLanguageCorrection = true
  text.recognitionLanguages = ["en-US"]
  let faces = VNDetectFaceRectanglesRequest()
  let handler = VNImageRequestHandler(cgImage: image, options: [:])
  try? handler.perform([text, faces])
  let tb: [TextBox] = (text.results ?? []).compactMap { o in
    guard let top = o.topCandidates(1).first else { return nil }
    let (x, y, w, h) = box(o.boundingBox)
    return TextBox(s: top.string, c: top.confidence, x: x, y: y, w: w, h: h)
  }
  let fb: [FaceBox] = (faces.results ?? []).map { f in
    let (x, y, w, h) = box(f.boundingBox)
    let deg = { (n: NSNumber?) -> Double? in n.map { $0.doubleValue * 180 / .pi } }
    return FaceBox(x: x, y: y, w: w, h: h, yaw: deg(f.yaw), pitch: deg(f.pitch), roll: deg(f.roll))
  }
  out.append(Frame(t: t, text: tb, faces: fb))
}
let enc = JSONEncoder()
FileHandle.standardOutput.write(try! enc.encode(out))
