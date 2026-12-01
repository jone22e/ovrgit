import XCTest

@testable import RecorderCore

/// Os mesmos casos do ScreenRx (zoomCamera.test.ts): a câmera daqui tem de se mover igual à de lá.
final class ZoomCameraTests: XCTestCase {
    private func zoom(_ start: Double, _ end: Double, _ x: Double, _ y: Double, scale: Double = 2) -> ZoomRegion {
        ZoomRegion(startMs: start, endMs: end, x: x, y: y, scale: scale)
    }

    func testEaseStartsAndEndsAtRest() {
        XCTAssertEqual(ZoomCamera.easeInOut(0), 0)
        XCTAssertEqual(ZoomCamera.easeInOut(1), 1)
        XCTAssertEqual(ZoomCamera.easeInOut(0.5), 0.5, accuracy: 1e-9)
        XCTAssertEqual(ZoomCamera.easeInOut(-1), 0)
        XCTAssertEqual(ZoomCamera.easeInOut(2), 1)
    }

    func testWholeFrameOutsideAnyZoom() {
        let zooms = [zoom(5000, 8000, 0.5, 0.5)]
        XCTAssertEqual(ZoomCamera.cameraAt(zooms, timeMs: 0), .identity)
        XCTAssertEqual(ZoomCamera.cameraAt(zooms, timeMs: 4999), .identity)
        XCTAssertEqual(ZoomCamera.cameraAt(zooms, timeMs: 8000), .identity)
        XCTAssertEqual(ZoomCamera.cameraAt([], timeMs: 1234), .identity)
    }

    func testFullyZoomedAfterTheTransition() {
        let zooms = [zoom(5000, 8000, 0.5, 0.5)]
        XCTAssertEqual(ZoomCamera.cameraAt(zooms, timeMs: 5000 + ZoomCamera.zoomInDurationMs).scale, 2, accuracy: 1e-9)
        XCTAssertEqual(ZoomCamera.cameraAt(zooms, timeMs: 6500).scale, 2, accuracy: 1e-9)
    }

    func testEasesInAndOutWithoutJumps() {
        let zooms = [zoom(5000, 8000, 0.5, 0.5)]
        let scales = stride(from: 4990.0, through: 8010.0, by: 10).map { ZoomCamera.cameraAt(zooms, timeMs: $0).scale }
        XCTAssertEqual(scales.first, 1)
        XCTAssertEqual(scales.last, 1)
        XCTAssertEqual(scales.max() ?? 0, 2, accuracy: 1e-9)
        let largestStep = zip(scales.dropFirst(), scales).map { abs($0 - $1) }.max() ?? 1
        XCTAssertLessThan(largestStep, 0.07)
        let peak = scales.firstIndex(of: scales.max() ?? 0) ?? 0
        for i in 1...peak { XCTAssertGreaterThanOrEqual(scales[i], scales[i - 1]) }
    }

    func testKeepsTheViewInsideTheFrameNearAnEdge() {
        let rect = ZoomCamera.visibleRect(ZoomCamera.cameraAt([zoom(0, 4000, 0.98, 0.02)], timeMs: 2000))
        XCTAssertLessThanOrEqual(rect.x + rect.width, 1 + 1e-9)
        XCTAssertGreaterThanOrEqual(rect.y, -1e-9)
        XCTAssertEqual(rect.width, 0.5, accuracy: 1e-9)
    }

    func testPansBetweenBackToBackZooms() {
        let pair = [zoom(0, 3000, 0.25, 0.5), zoom(3000, 6000, 0.75, 0.5)]
        for time in [2600.0, 2990, 3000, 3100, 3400] {
            XCTAssertEqual(ZoomCamera.cameraAt(pair, timeMs: time).scale, 2, accuracy: 1e-9)
        }
        XCTAssertEqual(ZoomCamera.cameraAt(pair, timeMs: 2990).centerX, 0.25, accuracy: 1e-9)
        XCTAssertEqual(ZoomCamera.cameraAt(pair, timeMs: 3000 + ZoomCamera.zoomInDurationMs).centerX, 0.75, accuracy: 1e-9)
        let midway = ZoomCamera.cameraAt(pair, timeMs: 3000 + ZoomCamera.zoomInDurationMs / 2).centerX
        XCTAssertGreaterThan(midway, 0.25)
        XCTAssertLessThan(midway, 0.75)
    }

    func testReturnsToTheWholeFrameWhenZoomsAreApart() {
        let pair = [zoom(0, 3000, 0.25, 0.5), zoom(3500, 6000, 0.75, 0.5)]
        XCTAssertEqual(ZoomCamera.cameraAt(pair, timeMs: 3200), .identity)
        XCTAssertLessThan(ZoomCamera.cameraAt(pair, timeMs: 2999).scale, 1.01)
    }

    func testFitsBothTransitionsIntoAShortZoom() {
        let brief = [zoom(1000, 1400, 0.5, 0.5)]
        XCTAssertEqual(ZoomCamera.cameraAt(brief, timeMs: 1000).scale, 1)
        XCTAssertEqual(ZoomCamera.cameraAt(brief, timeMs: 1200).scale, 2, accuracy: 1e-9)
        XCTAssertLessThan(ZoomCamera.cameraAt(brief, timeMs: 1399).scale, 1.05)
    }
}
