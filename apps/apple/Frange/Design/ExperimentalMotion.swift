import SwiftUI

// Source geometry and animation samples: ExperimentalAssets/Interfrange SVGs.
private struct ExperimentalAssetPath: Shape {
    let index: Int
    func path(in rect: CGRect) -> Path {
        var p = Path()
        switch index {
        case 0:
            p.move(to: CGPoint(x: 38.93, y: 134.07))
            p.addCurve(to: CGPoint(x: 43.73, y: 131.12), control1: CGPoint(x: 40.63, y: 133.73), control2: CGPoint(x: 42.01, y: 132.87))
            p.addCurve(to: CGPoint(x: 62.73, y: 85.73), control1: CGPoint(x: 52.44, y: 122.35), control2: CGPoint(x: 60.11, y: 104.00))
            p.addCurve(to: CGPoint(x: 63.29, y: 81.03), control1: CGPoint(x: 62.89, y: 84.57), control2: CGPoint(x: 62.95, y: 84.09))
            p.addCurve(to: CGPoint(x: 63.19, y: 51.24), control1: CGPoint(x: 64.33, y: 71.90), control2: CGPoint(x: 64.29, y: 61.21))
            p.addCurve(to: CGPoint(x: 48.17, y: 7.74), control1: CGPoint(x: 61.29, y: 34.16), control2: CGPoint(x: 55.71, y: 18.00))
            p.addCurve(to: CGPoint(x: 38.65, y: 2.01), control1: CGPoint(x: 44.68, y: 3.03), control2: CGPoint(x: 42.20, y: 1.52))
            p.addCurve(to: CGPoint(x: 33.24, y: 11.47), control1: CGPoint(x: 34.21, y: 2.62), control2: CGPoint(x: 31.60, y: 7.20))
            p.addCurve(to: CGPoint(x: 34.99, y: 14.08), control1: CGPoint(x: 33.54, y: 12.25), control2: CGPoint(x: 34.00, y: 12.91))
            p.addCurve(to: CGPoint(x: 48.15, y: 43.18), control1: CGPoint(x: 41.10, y: 21.29), control2: CGPoint(x: 45.74, y: 31.55))
            p.addCurve(to: CGPoint(x: 49.03, y: 47.92), control1: CGPoint(x: 48.69, y: 45.85), control2: CGPoint(x: 48.82, y: 46.52))
            p.addCurve(to: CGPoint(x: 49.55, y: 81.51), control1: CGPoint(x: 50.84, y: 59.27), control2: CGPoint(x: 50.99, y: 70.41))
            p.addCurve(to: CGPoint(x: 32.90, y: 122.25), control1: CGPoint(x: 47.37, y: 98.01), control2: CGPoint(x: 41.34, y: 112.75))
            p.addCurve(to: CGPoint(x: 31.15, y: 124.59), control1: CGPoint(x: 31.88, y: 123.37), control2: CGPoint(x: 31.45, y: 123.97))
            p.addCurve(to: CGPoint(x: 38.93, y: 134.07), control1: CGPoint(x: 28.70, y: 129.79), control2: CGPoint(x: 33.18, y: 135.24))
            p.closeSubpath()
        case 1:
            p.move(to: CGPoint(x: 102.93, y: 134.01))
            p.addCurve(to: CGPoint(x: 107.14, y: 124.16), control1: CGPoint(x: 107.29, y: 132.85), control2: CGPoint(x: 109.31, y: 128.06))
            p.addCurve(to: CGPoint(x: 105.24, y: 121.75), control1: CGPoint(x: 106.90, y: 123.73), control2: CGPoint(x: 106.27, y: 122.94))
            p.addCurve(to: CGPoint(x: 88.69, y: 54.75), control1: CGPoint(x: 92.57, y: 107.12), control2: CGPoint(x: 86.20, y: 81.31))
            p.addCurve(to: CGPoint(x: 103.84, y: 13.88), control1: CGPoint(x: 90.29, y: 37.82), control2: CGPoint(x: 95.61, y: 23.47))
            p.addCurve(to: CGPoint(x: 105.71, y: 7.14), control1: CGPoint(x: 105.69, y: 11.73), control2: CGPoint(x: 106.32, y: 9.51))
            p.addCurve(to: CGPoint(x: 95.76, y: 2.66), control1: CGPoint(x: 104.64, y: 2.83), control2: CGPoint(x: 99.83, y: 0.68))
            p.addCurve(to: CGPoint(x: 82.15, y: 23.13), control1: CGPoint(x: 91.77, y: 4.58), control2: CGPoint(x: 86.22, y: 12.94))
            p.addCurve(to: CGPoint(x: 77.49, y: 94.71), control1: CGPoint(x: 74.09, y: 43.29), control2: CGPoint(x: 72.28, y: 71.15))
            p.addCurve(to: CGPoint(x: 94.79, y: 131.27), control1: CGPoint(x: 80.79, y: 109.56), control2: CGPoint(x: 87.72, y: 124.23))
            p.addCurve(to: CGPoint(x: 102.93, y: 134.01), control1: CGPoint(x: 97.31, y: 133.79), control2: CGPoint(x: 100.16, y: 134.74))
            p.closeSubpath()
        case 2:
            p.move(to: CGPoint(x: 8.73, y: 107.58))
            p.addCurve(to: CGPoint(x: 21.80, y: 93.74), control1: CGPoint(x: 13.12, y: 106.93), control2: CGPoint(x: 17.79, y: 102.00))
            p.addCurve(to: CGPoint(x: 19.20, y: 33.72), control1: CGPoint(x: 30.53, y: 75.78), control2: CGPoint(x: 29.34, y: 48.59))
            p.addCurve(to: CGPoint(x: 13.68, y: 27.35), control1: CGPoint(x: 17.34, y: 30.99), control2: CGPoint(x: 15.27, y: 28.62))
            p.addCurve(to: CGPoint(x: 1.96, y: 32.56), control1: CGPoint(x: 8.81, y: 23.47), control2: CGPoint(x: 1.72, y: 26.62))
            p.addCurve(to: CGPoint(x: 4.52, y: 37.90), control1: CGPoint(x: 2.03, y: 34.54), control2: CGPoint(x: 2.67, y: 35.86))
            p.addCurve(to: CGPoint(x: 6.70, y: 91.59), control1: CGPoint(x: 15.96, y: 50.53), control2: CGPoint(x: 17.02, y: 76.55))
            p.addCurve(to: CGPoint(x: 3.17, y: 96.07), control1: CGPoint(x: 5.73, y: 92.99), control2: CGPoint(x: 5.13, y: 93.74))
            p.addCurve(to: CGPoint(x: 1.03, y: 102.36), control1: CGPoint(x: 1.27, y: 98.31), control2: CGPoint(x: 0.65, y: 100.12))
            p.addCurve(to: CGPoint(x: 8.73, y: 107.58), control1: CGPoint(x: 1.62, y: 105.68), control2: CGPoint(x: 5.17, y: 108.07))
            p.closeSubpath()
        case 3:
            p.move(to: CGPoint(x: 131.52, y: 107.58))
            p.addCurve(to: CGPoint(x: 137.53, y: 101.11), control1: CGPoint(x: 135.01, y: 107.19), control2: CGPoint(x: 137.53, y: 104.47))
            p.addCurve(to: CGPoint(x: 134.65, y: 95.14), control1: CGPoint(x: 137.53, y: 99.04), control2: CGPoint(x: 136.87, y: 97.67))
            p.addCurve(to: CGPoint(x: 124.91, y: 62.25), control1: CGPoint(x: 127.52, y: 87.02), control2: CGPoint(x: 123.90, y: 74.85))
            p.addCurve(to: CGPoint(x: 134.19, y: 37.82), control1: CGPoint(x: 125.73, y: 52.06), control2: CGPoint(x: 128.87, y: 43.79))
            p.addCurve(to: CGPoint(x: 134.43, y: 27.28), control1: CGPoint(x: 137.51, y: 34.11), control2: CGPoint(x: 137.60, y: 30.06))
            p.addCurve(to: CGPoint(x: 124.00, y: 28.12), control1: CGPoint(x: 131.52, y: 24.70), control2: CGPoint(x: 127.19, y: 25.04))
            p.addCurve(to: CGPoint(x: 111.55, y: 75.50), control1: CGPoint(x: 113.96, y: 37.82), control2: CGPoint(x: 109.14, y: 56.22))
            p.addCurve(to: CGPoint(x: 121.12, y: 101.00), control1: CGPoint(x: 112.80, y: 85.30), control2: CGPoint(x: 116.10, y: 94.13))
            p.addCurve(to: CGPoint(x: 131.52, y: 107.58), control1: CGPoint(x: 124.61, y: 105.79), control2: CGPoint(x: 128.01, y: 107.94))
            p.closeSubpath()
        case 4:
            p.move(to: CGPoint(x: 39.5, y: 8.6))
            p.addCurve(to: CGPoint(x: 57.5, y: 66.5), control1: CGPoint(x: 51, y: 22), control2: CGPoint(x: 57.5, y: 42))
            p.addCurve(to: CGPoint(x: 37.4, y: 127.5), control1: CGPoint(x: 57.5, y: 91), control2: CGPoint(x: 50, y: 113))
        case 5:
            p.move(to: CGPoint(x: 99.1, y: 8.4))
            p.addCurve(to: CGPoint(x: 81.3, y: 66.5), control1: CGPoint(x: 88, y: 21), control2: CGPoint(x: 81.3, y: 42))
            p.addCurve(to: CGPoint(x: 101.4, y: 127.5), control1: CGPoint(x: 81.3, y: 91), control2: CGPoint(x: 88.6, y: 114))
        case 6:
            p.move(to: CGPoint(x: 8.7, y: 32.5))
            p.addCurve(to: CGPoint(x: 21.4, y: 67), control1: CGPoint(x: 17, y: 40), control2: CGPoint(x: 21.4, y: 53))
            p.addCurve(to: CGPoint(x: 7.1, y: 101.1), control1: CGPoint(x: 21.4, y: 81), control2: CGPoint(x: 15, y: 94))
        case 7:
            p.move(to: CGPoint(x: 130, y: 32.3))
            p.addCurve(to: CGPoint(x: 117.3, y: 67), control1: CGPoint(x: 121.8, y: 40.4), control2: CGPoint(x: 117.3, y: 53))
            p.addCurve(to: CGPoint(x: 131, y: 101.1), control1: CGPoint(x: 117.3, y: 81), control2: CGPoint(x: 123.5, y: 94))
        case 8:
            p.move(to: CGPoint(x: 40.5, y: 494.7))
            p.addCurve(to: CGPoint(x: 101.2, y: 430.5), control1: CGPoint(x: 60.9, y: 491.7), control2: CGPoint(x: 82.6, y: 468.8))
            p.addCurve(to: CGPoint(x: 89.1, y: 151.9), control1: CGPoint(x: 141.7, y: 347.1), control2: CGPoint(x: 136.2, y: 220.9))
            p.addCurve(to: CGPoint(x: 63.5, y: 122.3), control1: CGPoint(x: 80.5, y: 139.2), control2: CGPoint(x: 70.9, y: 128.2))
            p.addCurve(to: CGPoint(x: 9.1, y: 146.5), control1: CGPoint(x: 40.9, y: 104.3), control2: CGPoint(x: 8, y: 118.9))
            p.addCurve(to: CGPoint(x: 21, y: 171.3), control1: CGPoint(x: 9.4, y: 155.7), control2: CGPoint(x: 12.4, y: 161.8))
            p.addCurve(to: CGPoint(x: 31.1, y: 420.5), control1: CGPoint(x: 74.1, y: 229.9), control2: CGPoint(x: 79, y: 350.7))
            p.addCurve(to: CGPoint(x: 14.7, y: 441.3), control1: CGPoint(x: 26.6, y: 427), control2: CGPoint(x: 23.8, y: 430.5))
            p.addCurve(to: CGPoint(x: 4.8, y: 470.5), control1: CGPoint(x: 5.9, y: 451.7), control2: CGPoint(x: 3, y: 460.1))
            p.addCurve(to: CGPoint(x: 40.5, y: 494.7), control1: CGPoint(x: 7.5, y: 485.9), control2: CGPoint(x: 24, y: 497))
            p.closeSubpath()
        case 9:
            p.move(to: CGPoint(x: 180.7, y: 617.7))
            p.addCurve(to: CGPoint(x: 203, y: 604), control1: CGPoint(x: 188.6, y: 616.1), control2: CGPoint(x: 195, y: 612.1))
            p.addCurve(to: CGPoint(x: 291.2, y: 393.3), control1: CGPoint(x: 243.4, y: 563.3), control2: CGPoint(x: 279, y: 478.1))
            p.addCurve(to: CGPoint(x: 293.8, y: 371.5), control1: CGPoint(x: 291.9, y: 387.9), control2: CGPoint(x: 292.2, y: 385.7))
            p.addCurve(to: CGPoint(x: 293.3, y: 233.2), control1: CGPoint(x: 298.6, y: 329.1), control2: CGPoint(x: 298.4, y: 279.5))
            p.addCurve(to: CGPoint(x: 223.6, y: 31.3), control1: CGPoint(x: 284.5, y: 153.9), control2: CGPoint(x: 258.6, y: 78.9))
            p.addCurve(to: CGPoint(x: 179.4, y: 4.7), control1: CGPoint(x: 207.4, y: 9.4), control2: CGPoint(x: 195.9, y: 2.4))
            p.addCurve(to: CGPoint(x: 154.3, y: 48.6), control1: CGPoint(x: 158.8, y: 7.5), control2: CGPoint(x: 146.7, y: 28.8))
            p.addCurve(to: CGPoint(x: 162.4, y: 60.7), control1: CGPoint(x: 155.7, y: 52.2), control2: CGPoint(x: 157.8, y: 55.3))
            p.addCurve(to: CGPoint(x: 223.5, y: 195.8), control1: CGPoint(x: 190.8, y: 94.2), control2: CGPoint(x: 212.3, y: 141.8))
            p.addCurve(to: CGPoint(x: 227.6, y: 217.8), control1: CGPoint(x: 226, y: 208.2), control2: CGPoint(x: 226.6, y: 211.3))
            p.addCurve(to: CGPoint(x: 230, y: 373.7), control1: CGPoint(x: 236, y: 270.5), control2: CGPoint(x: 236.7, y: 322.2))
            p.addCurve(to: CGPoint(x: 152.7, y: 562.8), control1: CGPoint(x: 219.9, y: 450.3), control2: CGPoint(x: 191.9, y: 518.7))
            p.addCurve(to: CGPoint(x: 144.6, y: 573.7), control1: CGPoint(x: 148, y: 568), control2: CGPoint(x: 146, y: 570.8))
            p.addCurve(to: CGPoint(x: 180.7, y: 617.7), control1: CGPoint(x: 133.2, y: 597.8), control2: CGPoint(x: 154, y: 623.1))
            p.closeSubpath()
        case 10:
            p.move(to: CGPoint(x: 477.8, y: 617.4))
            p.addCurve(to: CGPoint(x: 497.3, y: 571.7), control1: CGPoint(x: 498, y: 612), control2: CGPoint(x: 507.4, y: 589.8))
            p.addCurve(to: CGPoint(x: 488.5, y: 560.5), control1: CGPoint(x: 496.2, y: 569.7), control2: CGPoint(x: 493.3, y: 566))
            p.addCurve(to: CGPoint(x: 411.7, y: 249.5), control1: CGPoint(x: 429.7, y: 492.6), control2: CGPoint(x: 400.1, y: 372.8))
            p.addCurve(to: CGPoint(x: 482, y: 59.8), control1: CGPoint(x: 419.1, y: 170.9), control2: CGPoint(x: 443.8, y: 104.3))
            p.addCurve(to: CGPoint(x: 490.7, y: 28.5), control1: CGPoint(x: 490.6, y: 49.8), control2: CGPoint(x: 493.5, y: 39.5))
            p.addCurve(to: CGPoint(x: 444.5, y: 7.7), control1: CGPoint(x: 485.7, y: 8.5), control2: CGPoint(x: 463.4, y: -1.5))
            p.addCurve(to: CGPoint(x: 381.3, y: 102.7), control1: CGPoint(x: 426, y: 16.6), control2: CGPoint(x: 400.2, y: 55.4))
            p.addCurve(to: CGPoint(x: 359.7, y: 435), control1: CGPoint(x: 343.9, y: 196.3), control2: CGPoint(x: 335.5, y: 325.6))
            p.addCurve(to: CGPoint(x: 440, y: 604.7), control1: CGPoint(x: 375, y: 503.9), control2: CGPoint(x: 407.2, y: 572))
            p.addCurve(to: CGPoint(x: 477.8, y: 617.4), control1: CGPoint(x: 451.7, y: 616.4), control2: CGPoint(x: 464.9, y: 620.8))
            p.closeSubpath()
        case 11:
            p.move(to: CGPoint(x: 610.5, y: 494.7))
            p.addCurve(to: CGPoint(x: 638.4, y: 464.7), control1: CGPoint(x: 626.7, y: 492.9), control2: CGPoint(x: 638.4, y: 480.3))
            p.addCurve(to: CGPoint(x: 625, y: 437), control1: CGPoint(x: 638.4, y: 455.1), control2: CGPoint(x: 635.3, y: 448.7))
            p.addCurve(to: CGPoint(x: 579.8, y: 284.3), control1: CGPoint(x: 591.9, y: 399.3), control2: CGPoint(x: 575.1, y: 342.8))
            p.addCurve(to: CGPoint(x: 622.9, y: 170.9), control1: CGPoint(x: 583.6, y: 237), control2: CGPoint(x: 598.2, y: 198.6))
            p.addCurve(to: CGPoint(x: 624, y: 122), control1: CGPoint(x: 638.3, y: 153.7), control2: CGPoint(x: 638.7, y: 134.9))
            p.addCurve(to: CGPoint(x: 575.6, y: 125.9), control1: CGPoint(x: 610.5, y: 110), control2: CGPoint(x: 590.4, y: 111.6))
            p.addCurve(to: CGPoint(x: 517.8, y: 345.8), control1: CGPoint(x: 529, y: 170.9), control2: CGPoint(x: 506.6, y: 256.3))
            p.addCurve(to: CGPoint(x: 562.2, y: 464.2), control1: CGPoint(x: 523.6, y: 391.3), control2: CGPoint(x: 538.9, y: 432.3))
            p.addCurve(to: CGPoint(x: 610.5, y: 494.7), control1: CGPoint(x: 578.4, y: 486.4), control2: CGPoint(x: 594.2, y: 496.4))
            p.closeSubpath()
        case 12:
            p.move(to: CGPoint(x: 848.32, y: 162.80))
            p.addCurve(to: CGPoint(x: 815.22, y: 136.10), control1: CGPoint(x: 829.92, y: 161.20), control2: CGPoint(x: 817.52, y: 151.10))
            p.addCurve(to: CGPoint(x: 821.52, y: 132.50), control1: CGPoint(x: 814.72, y: 132.70), control2: CGPoint(x: 815.02, y: 132.50))
            p.addCurve(to: CGPoint(x: 827.82, y: 136.40), control1: CGPoint(x: 827.12, y: 132.50), control2: CGPoint(x: 826.92, y: 132.30))
            p.addCurve(to: CGPoint(x: 852.52, y: 152.10), control1: CGPoint(x: 830.32, y: 146.70), control2: CGPoint(x: 838.82, y: 152.10))
            p.addCurve(to: CGPoint(x: 880.22, y: 117.90), control1: CGPoint(x: 872.02, y: 152.10), control2: CGPoint(x: 879.82, y: 142.50))
            p.addCurve(to: CGPoint(x: 878.02, y: 111.40), control1: CGPoint(x: 880.32, y: 108.10), control2: CGPoint(x: 880.22, y: 107.70))
            p.addCurve(to: CGPoint(x: 818.22, y: 110.90), control1: CGPoint(x: 866.72, y: 130.60), control2: CGPoint(x: 831.22, y: 130.40))
            p.addCurve(to: CGPoint(x: 819.02, y: 55.60), control1: CGPoint(x: 808.52, y: 96.30), control2: CGPoint(x: 808.82, y: 70.90))
            p.addCurve(to: CGPoint(x: 877.42, y: 52.20), control1: CGPoint(x: 832.62, y: 35.10), control2: CGPoint(x: 864.82, y: 33.30))
            p.addCurve(to: CGPoint(x: 880.32, y: 48.00), control1: CGPoint(x: 880.12, y: 56.30), control2: CGPoint(x: 880.32, y: 56.10))
            p.addCurve(to: CGPoint(x: 880.62, y: 41.90), control1: CGPoint(x: 880.32, y: 43.50), control2: CGPoint(x: 880.32, y: 42.20))
            p.addCurve(to: CGPoint(x: 891.92, y: 41.90), control1: CGPoint(x: 881.12, y: 41.20), control2: CGPoint(x: 890.92, y: 41.30))
            p.addCurve(to: CGPoint(x: 891.72, y: 128.00), control1: CGPoint(x: 892.82, y: 42.50), control2: CGPoint(x: 892.62, y: 121.00))
            p.addCurve(to: CGPoint(x: 848.32, y: 162.80), control1: CGPoint(x: 888.52, y: 152.40), control2: CGPoint(x: 872.72, y: 165.10))
            p.closeSubpath()
            p.move(to: CGPoint(x: 418.62, y: 128.80))
            p.addCurve(to: CGPoint(x: 382.92, y: 84.40), control1: CGPoint(x: 395.02, y: 126.40), control2: CGPoint(x: 382.82, y: 111.30))
            p.addCurve(to: CGPoint(x: 424.12, y: 39.40), control1: CGPoint(x: 382.92, y: 56.00), control2: CGPoint(x: 398.32, y: 39.30))
            p.addCurve(to: CGPoint(x: 462.72, y: 80.90), control1: CGPoint(x: 448.52, y: 39.50), control2: CGPoint(x: 462.72, y: 54.80))
            p.addCurve(to: CGPoint(x: 429.32, y: 87.50), control1: CGPoint(x: 462.82, y: 88.50), control2: CGPoint(x: 467.72, y: 87.50))
            p.addCurve(to: CGPoint(x: 396.12, y: 90.80), control1: CGPoint(x: 391.62, y: 87.50), control2: CGPoint(x: 395.82, y: 87.10))
            p.addCurve(to: CGPoint(x: 422.62, y: 117.90), control1: CGPoint(x: 397.42, y: 108.20), control2: CGPoint(x: 406.12, y: 117.10))
            p.addCurve(to: CGPoint(x: 448.42, y: 101.90), control1: CGPoint(x: 436.22, y: 118.60), control2: CGPoint(x: 445.72, y: 112.70))
            p.addCurve(to: CGPoint(x: 455.42, y: 98.50), control1: CGPoint(x: 449.32, y: 98.20), control2: CGPoint(x: 448.92, y: 98.40))
            p.addCurve(to: CGPoint(x: 460.82, y: 104.30), control1: CGPoint(x: 462.32, y: 98.60), control2: CGPoint(x: 462.32, y: 98.50))
            p.addCurve(to: CGPoint(x: 418.62, y: 128.80), control1: CGPoint(x: 456.52, y: 121.30), control2: CGPoint(x: 439.82, y: 131.00))
            p.closeSubpath()
            p.move(to: CGPoint(x: 657.52, y: 128.80))
            p.addCurve(to: CGPoint(x: 632.62, y: 103.10), control1: CGPoint(x: 640.42, y: 126.80), control2: CGPoint(x: 632.12, y: 118.30))
            p.addCurve(to: CGPoint(x: 639.32, y: 86.60), control1: CGPoint(x: 632.82, y: 95.70), control2: CGPoint(x: 634.72, y: 91.00))
            p.addCurve(to: CGPoint(x: 669.32, y: 77.60), control1: CGPoint(x: 645.52, y: 80.70), control2: CGPoint(x: 651.92, y: 78.80))
            p.addCurve(to: CGPoint(x: 692.22, y: 67.20), control1: CGPoint(x: 686.52, y: 76.50), control2: CGPoint(x: 690.62, y: 74.60))
            p.addCurve(to: CGPoint(x: 671.02, y: 49.70), control1: CGPoint(x: 694.52, y: 56.20), control2: CGPoint(x: 686.72, y: 49.80))
            p.addCurve(to: CGPoint(x: 649.62, y: 65.40), control1: CGPoint(x: 657.82, y: 49.70), control2: CGPoint(x: 651.92, y: 54.10))
            p.addCurve(to: CGPoint(x: 643.32, y: 68.40), control1: CGPoint(x: 649.02, y: 68.50), control2: CGPoint(x: 649.22, y: 68.40))
            p.addCurve(to: CGPoint(x: 637.42, y: 65.50), control1: CGPoint(x: 637.22, y: 68.40), control2: CGPoint(x: 637.32, y: 68.50))
            p.addCurve(to: CGPoint(x: 675.52, y: 39.30), control1: CGPoint(x: 638.12, y: 47.90), control2: CGPoint(x: 652.52, y: 38.00))
            p.addCurve(to: CGPoint(x: 704.82, y: 59.00), control1: CGPoint(x: 692.52, y: 40.20), control2: CGPoint(x: 702.02, y: 46.60))
            p.addCurve(to: CGPoint(x: 705.02, y: 126.00), control1: CGPoint(x: 705.62, y: 62.60), control2: CGPoint(x: 705.82, y: 125.00))
            p.addCurve(to: CGPoint(x: 699.42, y: 126.70), control1: CGPoint(x: 704.62, y: 126.60), control2: CGPoint(x: 704.52, y: 126.60))
            p.addCurve(to: CGPoint(x: 693.02, y: 119.70), control1: CGPoint(x: 692.42, y: 126.80), control2: CGPoint(x: 693.02, y: 127.40))
            p.addCurve(to: CGPoint(x: 690.12, y: 116.10), control1: CGPoint(x: 693.02, y: 112.30), control2: CGPoint(x: 692.92, y: 112.20))
            p.addCurve(to: CGPoint(x: 657.52, y: 128.80), control1: CGPoint(x: 683.52, y: 125.50), control2: CGPoint(x: 670.82, y: 130.50))
            p.closeSubpath()
            p.move(to: CGPoint(x: 942.52, y: 128.80))
            p.addCurve(to: CGPoint(x: 907.52, y: 90.00), control1: CGPoint(x: 920.52, y: 126.10), control2: CGPoint(x: 909.02, y: 113.40))
            p.addCurve(to: CGPoint(x: 948.62, y: 39.40), control1: CGPoint(x: 905.42, y: 58.90), control2: CGPoint(x: 921.32, y: 39.30))
            p.addCurve(to: CGPoint(x: 986.82, y: 70.30), control1: CGPoint(x: 969.02, y: 39.40), control2: CGPoint(x: 982.82, y: 50.60))
            p.addCurve(to: CGPoint(x: 986.82, y: 87.00), control1: CGPoint(x: 987.72, y: 74.70), control2: CGPoint(x: 987.72, y: 86.30))
            p.addCurve(to: CGPoint(x: 954.02, y: 87.50), control1: CGPoint(x: 986.22, y: 87.50), control2: CGPoint(x: 985.32, y: 87.50))
            p.addCurve(to: CGPoint(x: 920.52, y: 89.90), control1: CGPoint(x: 917.32, y: 87.50), control2: CGPoint(x: 920.72, y: 87.30))
            p.addCurve(to: CGPoint(x: 953.42, y: 117.70), control1: CGPoint(x: 919.82, y: 107.70), control2: CGPoint(x: 934.52, y: 120.20))
            p.addCurve(to: CGPoint(x: 972.92, y: 102.30), control1: CGPoint(x: 963.92, y: 116.30), control2: CGPoint(x: 969.92, y: 111.60))
            p.addCurve(to: CGPoint(x: 980.42, y: 98.70), control1: CGPoint(x: 974.22, y: 98.50), control2: CGPoint(x: 973.72, y: 98.80))
            p.addCurve(to: CGPoint(x: 985.92, y: 103.60), control1: CGPoint(x: 987.32, y: 98.70), control2: CGPoint(x: 987.02, y: 98.40))
            p.addCurve(to: CGPoint(x: 942.52, y: 128.80), control1: CGPoint(x: 982.12, y: 120.80), control2: CGPoint(x: 963.92, y: 131.50))
            p.closeSubpath()
            p.move(to: CGPoint(x: 358.12, y: 127.20))
            p.addCurve(to: CGPoint(x: 342.02, y: 115.10), control1: CGPoint(x: 348.82, y: 126.00), control2: CGPoint(x: 344.12, y: 122.40))
            p.addCurve(to: CGPoint(x: 341.32, y: 82.90), control1: CGPoint(x: 341.42, y: 113.10), control2: CGPoint(x: 341.42, y: 113.10))
            p.addCurve(to: CGPoint(x: 340.92, y: 52.30), control1: CGPoint(x: 341.22, y: 66.20), control2: CGPoint(x: 341.02, y: 52.50))
            p.addCurve(to: CGPoint(x: 333.92, y: 51.70), control1: CGPoint(x: 340.52, y: 51.70), control2: CGPoint(x: 339.02, y: 51.60))
            p.addCurve(to: CGPoint(x: 326.32, y: 45.80), control1: CGPoint(x: 326.02, y: 51.80), control2: CGPoint(x: 326.12, y: 51.90))
            p.addCurve(to: CGPoint(x: 334.02, y: 41.20), control1: CGPoint(x: 326.42, y: 41.10), control2: CGPoint(x: 325.82, y: 41.40))
            p.addCurve(to: CGPoint(x: 340.82, y: 40.80), control1: CGPoint(x: 338.82, y: 41.20), control2: CGPoint(x: 340.62, y: 41.00))
            p.addCurve(to: CGPoint(x: 341.22, y: 27.50), control1: CGPoint(x: 341.12, y: 40.50), control2: CGPoint(x: 341.12, y: 37.70))
            p.addCurve(to: CGPoint(x: 347.52, y: 13.70), control1: CGPoint(x: 341.32, y: 11.80), control2: CGPoint(x: 340.42, y: 13.70))
            p.addCurve(to: CGPoint(x: 353.72, y: 27.30), control1: CGPoint(x: 354.52, y: 13.80), control2: CGPoint(x: 353.62, y: 11.90))
            p.addCurve(to: CGPoint(x: 354.12, y: 40.50), control1: CGPoint(x: 353.82, y: 34.40), control2: CGPoint(x: 354.02, y: 40.30))
            p.addCurve(to: CGPoint(x: 363.32, y: 41.20), control1: CGPoint(x: 354.42, y: 41.20), control2: CGPoint(x: 355.02, y: 41.20))
            p.addCurve(to: CGPoint(x: 372.52, y: 46.00), control1: CGPoint(x: 373.22, y: 41.30), control2: CGPoint(x: 372.32, y: 40.80))
            p.addCurve(to: CGPoint(x: 371.92, y: 51.30), control1: CGPoint(x: 372.52, y: 49.30), control2: CGPoint(x: 372.42, y: 50.50))
            p.addCurve(to: CGPoint(x: 363.32, y: 51.50), control1: CGPoint(x: 371.92, y: 51.30), control2: CGPoint(x: 368.02, y: 51.40))
            p.addCurve(to: CGPoint(x: 354.32, y: 52.10), control1: CGPoint(x: 355.62, y: 51.60), control2: CGPoint(x: 354.72, y: 51.70))
            p.addCurve(to: CGPoint(x: 354.02, y: 105.90), control1: CGPoint(x: 353.82, y: 52.60), control2: CGPoint(x: 353.52, y: 100.90))
            p.addCurve(to: CGPoint(x: 367.42, y: 116.90), control1: CGPoint(x: 354.82, y: 114.40), control2: CGPoint(x: 357.62, y: 116.60))
            p.addCurve(to: CGPoint(x: 373.52, y: 121.30), control1: CGPoint(x: 373.82, y: 117.10), control2: CGPoint(x: 373.42, y: 116.80))
            p.addCurve(to: CGPoint(x: 372.62, y: 126.90), control1: CGPoint(x: 373.62, y: 125.50), control2: CGPoint(x: 373.42, y: 126.40))
            p.addCurve(to: CGPoint(x: 358.12, y: 127.20), control1: CGPoint(x: 371.92, y: 127.40), control2: CGPoint(x: 361.12, y: 127.60))
            p.closeSubpath()
            p.move(to: CGPoint(x: 207.12, y: 126.40))
            p.addCurve(to: CGPoint(x: 206.52, y: 124.70), control1: CGPoint(x: 206.82, y: 126.20), control2: CGPoint(x: 206.62, y: 125.60))
            p.addCurve(to: CGPoint(x: 206.62, y: 10.40), control1: CGPoint(x: 206.12, y: 122.00), control2: CGPoint(x: 206.22, y: 10.90))
            p.addCurve(to: CGPoint(x: 218.92, y: 10.30), control1: CGPoint(x: 207.12, y: 9.70), control2: CGPoint(x: 218.22, y: 9.60))
            p.addCurve(to: CGPoint(x: 218.82, y: 126.00), control1: CGPoint(x: 219.62, y: 11.00), control2: CGPoint(x: 219.52, y: 125.10))
            p.addCurve(to: CGPoint(x: 207.12, y: 126.40), control1: CGPoint(x: 218.22, y: 126.80), control2: CGPoint(x: 208.12, y: 127.10))
            p.closeSubpath()
            p.move(to: CGPoint(x: 243.12, y: 126.50))
            p.addCurve(to: CGPoint(x: 242.42, y: 125.90), control1: CGPoint(x: 242.82, y: 126.30), control2: CGPoint(x: 242.52, y: 126.00))
            p.addCurve(to: CGPoint(x: 242.22, y: 42.50), control1: CGPoint(x: 242.32, y: 125.60), control2: CGPoint(x: 242.12, y: 44.30))
            p.addCurve(to: CGPoint(x: 248.12, y: 41.20), control1: CGPoint(x: 242.32, y: 41.30), control2: CGPoint(x: 242.82, y: 41.20))
            p.addCurve(to: CGPoint(x: 254.32, y: 48.40), control1: CGPoint(x: 254.92, y: 41.20), control2: CGPoint(x: 254.22, y: 40.50))
            p.addCurve(to: CGPoint(x: 256.82, y: 52.70), control1: CGPoint(x: 254.32, y: 56.40), control2: CGPoint(x: 254.42, y: 56.70))
            p.addCurve(to: CGPoint(x: 283.72, y: 39.40), control1: CGPoint(x: 262.12, y: 43.80), control2: CGPoint(x: 270.92, y: 39.40))
            p.addCurve(to: CGPoint(x: 314.02, y: 63.40), control1: CGPoint(x: 301.52, y: 39.30), control2: CGPoint(x: 312.12, y: 47.70))
            p.addCurve(to: CGPoint(x: 313.72, y: 126.20), control1: CGPoint(x: 314.52, y: 68.10), control2: CGPoint(x: 314.32, y: 125.70))
            p.addCurve(to: CGPoint(x: 302.92, y: 126.40), control1: CGPoint(x: 313.12, y: 126.90), control2: CGPoint(x: 303.72, y: 127.00))
            p.addCurve(to: CGPoint(x: 301.92, y: 97.10), control1: CGPoint(x: 302.12, y: 125.80), control2: CGPoint(x: 302.02, y: 124.00))
            p.addCurve(to: CGPoint(x: 299.22, y: 59.80), control1: CGPoint(x: 301.72, y: 64.80), control2: CGPoint(x: 301.72, y: 64.80))
            p.addCurve(to: CGPoint(x: 258.32, y: 62.30), control1: CGPoint(x: 292.32, y: 45.80), control2: CGPoint(x: 266.32, y: 47.40))
            p.addCurve(to: CGPoint(x: 254.52, y: 99.30), control1: CGPoint(x: 254.62, y: 69.00), control2: CGPoint(x: 254.72, y: 68.50))
            p.addCurve(to: CGPoint(x: 253.92, y: 126.20), control1: CGPoint(x: 254.42, y: 124.20), control2: CGPoint(x: 254.32, y: 125.80))
            p.addCurve(to: CGPoint(x: 243.12, y: 126.50), control1: CGPoint(x: 253.42, y: 126.70), control2: CGPoint(x: 244.12, y: 127.00))
            p.closeSubpath()
            p.move(to: CGPoint(x: 586.12, y: 126.50))
            p.addCurve(to: CGPoint(x: 585.22, y: 125.60), control1: CGPoint(x: 585.72, y: 126.40), control2: CGPoint(x: 585.42, y: 126.00))
            p.addCurve(to: CGPoint(x: 585.32, y: 41.90), control1: CGPoint(x: 584.92, y: 124.70), control2: CGPoint(x: 585.02, y: 42.60))
            p.addCurve(to: CGPoint(x: 591.82, y: 41.00), control1: CGPoint(x: 585.72, y: 41.20), control2: CGPoint(x: 587.22, y: 41.00))
            p.addCurve(to: CGPoint(x: 597.02, y: 47.90), control1: CGPoint(x: 597.52, y: 41.10), control2: CGPoint(x: 597.02, y: 40.50))
            p.addCurve(to: CGPoint(x: 599.32, y: 52.00), control1: CGPoint(x: 597.02, y: 55.20), control2: CGPoint(x: 597.22, y: 55.60))
            p.addCurve(to: CGPoint(x: 622.62, y: 40.20), control1: CGPoint(x: 604.22, y: 43.90), control2: CGPoint(x: 611.62, y: 40.10))
            p.addCurve(to: CGPoint(x: 629.92, y: 46.70), control1: CGPoint(x: 630.22, y: 40.20), control2: CGPoint(x: 630.02, y: 40.10))
            p.addCurve(to: CGPoint(x: 623.22, y: 52.30), control1: CGPoint(x: 629.92, y: 52.70), control2: CGPoint(x: 630.52, y: 52.20))
            p.addCurve(to: CGPoint(x: 600.42, y: 64.50), control1: CGPoint(x: 610.32, y: 52.60), control2: CGPoint(x: 604.42, y: 55.80))
            p.addCurve(to: CGPoint(x: 597.32, y: 105.70), control1: CGPoint(x: 597.62, y: 70.80), control2: CGPoint(x: 597.32, y: 74.70))
            p.addCurve(to: CGPoint(x: 596.72, y: 126.20), control1: CGPoint(x: 597.32, y: 125.40), control2: CGPoint(x: 597.22, y: 125.80))
            p.addCurve(to: CGPoint(x: 586.12, y: 126.50), control1: CGPoint(x: 596.22, y: 126.80), control2: CGPoint(x: 587.32, y: 127.00))
            p.closeSubpath()
            p.move(to: CGPoint(x: 725.32, y: 126.20))
            p.addCurve(to: CGPoint(x: 725.02, y: 42.70), control1: CGPoint(x: 724.72, y: 125.70), control2: CGPoint(x: 724.42, y: 44.70))
            p.addCurve(to: CGPoint(x: 730.82, y: 41.30), control1: CGPoint(x: 725.42, y: 41.40), control2: CGPoint(x: 726.12, y: 41.20))
            p.addCurve(to: CGPoint(x: 737.12, y: 48.10), control1: CGPoint(x: 737.52, y: 41.30), control2: CGPoint(x: 737.32, y: 41.00))
            p.addCurve(to: CGPoint(x: 739.12, y: 53.10), control1: CGPoint(x: 736.82, y: 55.30), control2: CGPoint(x: 737.22, y: 56.10))
            p.addCurve(to: CGPoint(x: 766.72, y: 39.10), control1: CGPoint(x: 745.32, y: 43.40), control2: CGPoint(x: 753.82, y: 39.20))
            p.addCurve(to: CGPoint(x: 796.82, y: 66.20), control1: CGPoint(x: 785.42, y: 39.10), control2: CGPoint(x: 795.42, y: 48.10))
            p.addCurve(to: CGPoint(x: 796.32, y: 126.00), control1: CGPoint(x: 797.32, y: 72.80), control2: CGPoint(x: 796.92, y: 125.40))
            p.addCurve(to: CGPoint(x: 785.12, y: 126.00), control1: CGPoint(x: 795.72, y: 126.80), control2: CGPoint(x: 785.82, y: 126.70))
            p.addCurve(to: CGPoint(x: 784.52, y: 96.50), control1: CGPoint(x: 784.62, y: 125.50), control2: CGPoint(x: 784.62, y: 124.50))
            p.addCurve(to: CGPoint(x: 782.52, y: 61.10), control1: CGPoint(x: 784.32, y: 64.20), control2: CGPoint(x: 784.42, y: 65.80))
            p.addCurve(to: CGPoint(x: 742.02, y: 60.50), control1: CGPoint(x: 776.62, y: 47.00), control2: CGPoint(x: 751.42, y: 46.60))
            p.addCurve(to: CGPoint(x: 737.32, y: 101.60), control1: CGPoint(x: 737.52, y: 67.10), control2: CGPoint(x: 737.32, y: 69.50))
            p.addCurve(to: CGPoint(x: 736.82, y: 126.30), control1: CGPoint(x: 737.32, y: 124.80), control2: CGPoint(x: 737.22, y: 125.90))
            p.addCurve(to: CGPoint(x: 725.32, y: 126.20), control1: CGPoint(x: 736.02, y: 127.00), control2: CGPoint(x: 726.02, y: 127.00))
            p.closeSubpath()
            p.move(to: CGPoint(x: 479.52, y: 126.00))
            p.addCurve(to: CGPoint(x: 478.92, y: 49.90), control1: CGPoint(x: 479.02, y: 125.50), control2: CGPoint(x: 478.52, y: 67.40))
            p.addCurve(to: CGPoint(x: 484.92, y: 41.20), control1: CGPoint(x: 479.12, y: 40.30), control2: CGPoint(x: 478.42, y: 41.20))
            p.addCurve(to: CGPoint(x: 490.92, y: 48.10), control1: CGPoint(x: 491.52, y: 41.20), control2: CGPoint(x: 490.92, y: 40.60))
            p.addCurve(to: CGPoint(x: 493.52, y: 51.90), control1: CGPoint(x: 490.92, y: 55.70), control2: CGPoint(x: 490.92, y: 55.80))
            p.addCurve(to: CGPoint(x: 516.52, y: 40.10), control1: CGPoint(x: 498.82, y: 44.00), control2: CGPoint(x: 505.72, y: 40.50))
            p.addCurve(to: CGPoint(x: 524.22, y: 46.30), control1: CGPoint(x: 524.52, y: 39.80), control2: CGPoint(x: 524.32, y: 39.60))
            p.addCurve(to: CGPoint(x: 516.72, y: 52.60), control1: CGPoint(x: 524.12, y: 53.20), control2: CGPoint(x: 524.82, y: 52.60))
            p.addCurve(to: CGPoint(x: 495.82, y: 62.30), control1: CGPoint(x: 505.72, y: 52.70), control2: CGPoint(x: 500.52, y: 55.10))
            p.addCurve(to: CGPoint(x: 491.02, y: 102.50), control1: CGPoint(x: 491.32, y: 69.20), control2: CGPoint(x: 491.02, y: 72.00))
            p.addCurve(to: CGPoint(x: 490.62, y: 125.90), control1: CGPoint(x: 491.02, y: 122.80), control2: CGPoint(x: 491.02, y: 125.50))
            p.addCurve(to: CGPoint(x: 479.52, y: 126.00), control1: CGPoint(x: 490.12, y: 126.70), control2: CGPoint(x: 480.32, y: 126.80))
            p.closeSubpath()
            p.move(to: CGPoint(x: 544.42, y: 126.10))
            p.addCurve(to: CGPoint(x: 543.72, y: 89.30), control1: CGPoint(x: 543.92, y: 125.80), control2: CGPoint(x: 543.92, y: 125.10))
            p.addCurve(to: CGPoint(x: 543.32, y: 52.30), control1: CGPoint(x: 543.72, y: 60.60), control2: CGPoint(x: 543.62, y: 52.80))
            p.addCurve(to: CGPoint(x: 536.22, y: 51.60), control1: CGPoint(x: 542.92, y: 51.50), control2: CGPoint(x: 541.82, y: 51.40))
            p.addCurve(to: CGPoint(x: 529.32, y: 46.30), control1: CGPoint(x: 528.82, y: 51.80), control2: CGPoint(x: 529.32, y: 52.10))
            p.addCurve(to: CGPoint(x: 536.52, y: 41.30), control1: CGPoint(x: 529.22, y: 40.70), control2: CGPoint(x: 528.52, y: 41.30))
            p.addCurve(to: CGPoint(x: 543.72, y: 32.40), control1: CGPoint(x: 544.42, y: 41.20), control2: CGPoint(x: 543.52, y: 42.40))
            p.addCurve(to: CGPoint(x: 566.02, y: 6.40), control1: CGPoint(x: 544.32, y: 13.80), control2: CGPoint(x: 550.52, y: 6.40))
            p.addCurve(to: CGPoint(x: 574.62, y: 12.50), control1: CGPoint(x: 574.32, y: 6.40), control2: CGPoint(x: 574.62, y: 6.60))
            p.addCurve(to: CGPoint(x: 570.72, y: 17.80), control1: CGPoint(x: 574.62, y: 18.20), control2: CGPoint(x: 574.92, y: 17.90))
            p.addCurve(to: CGPoint(x: 556.32, y: 33.90), control1: CGPoint(x: 558.52, y: 17.60), control2: CGPoint(x: 556.32, y: 20.00))
            p.addCurve(to: CGPoint(x: 564.72, y: 41.40), control1: CGPoint(x: 556.22, y: 42.10), control2: CGPoint(x: 555.22, y: 41.10))
            p.addCurve(to: CGPoint(x: 573.52, y: 47.00), control1: CGPoint(x: 574.42, y: 41.60), control2: CGPoint(x: 573.62, y: 41.10))
            p.addCurve(to: CGPoint(x: 564.62, y: 51.50), control1: CGPoint(x: 573.32, y: 51.80), control2: CGPoint(x: 574.22, y: 51.30))
            p.addCurve(to: CGPoint(x: 556.42, y: 52.10), control1: CGPoint(x: 557.22, y: 51.60), control2: CGPoint(x: 556.72, y: 51.70))
            p.addCurve(to: CGPoint(x: 556.02, y: 88.90), control1: CGPoint(x: 556.12, y: 52.50), control2: CGPoint(x: 556.02, y: 58.00))
            p.addCurve(to: CGPoint(x: 555.52, y: 125.80), control1: CGPoint(x: 556.02, y: 125.20), control2: CGPoint(x: 556.02, y: 125.20))
            p.addCurve(to: CGPoint(x: 544.42, y: 126.10), control1: CGPoint(x: 554.92, y: 126.60), control2: CGPoint(x: 545.42, y: 126.90))
            p.closeSubpath()
            p.move(to: CGPoint(x: 672.82, y: 117.40))
            p.addCurve(to: CGPoint(x: 692.62, y: 87.00), control1: CGPoint(x: 685.92, y: 114.00), control2: CGPoint(x: 692.42, y: 104.00))
            p.addCurve(to: CGPoint(x: 690.62, y: 83.20), control1: CGPoint(x: 692.62, y: 81.70), control2: CGPoint(x: 692.62, y: 81.60))
            p.addCurve(to: CGPoint(x: 671.72, y: 87.90), control1: CGPoint(x: 687.22, y: 86.20), control2: CGPoint(x: 683.02, y: 87.20))
            p.addCurve(to: CGPoint(x: 647.12, y: 98.30), control1: CGPoint(x: 655.12, y: 88.80), control2: CGPoint(x: 649.62, y: 91.20))
            p.addCurve(to: CGPoint(x: 672.82, y: 117.40), control1: CGPoint(x: 642.32, y: 111.80), control2: CGPoint(x: 655.72, y: 121.80))
            p.closeSubpath()
            p.move(to: CGPoint(x: 856.52, y: 114.40))
            p.addCurve(to: CGPoint(x: 880.32, y: 82.70), control1: CGPoint(x: 871.42, y: 112.20), control2: CGPoint(x: 880.32, y: 100.50))
            p.addCurve(to: CGPoint(x: 852.72, y: 50.40), control1: CGPoint(x: 880.32, y: 62.40), control2: CGPoint(x: 870.02, y: 50.40))
            p.addCurve(to: CGPoint(x: 824.62, y: 84.00), control1: CGPoint(x: 834.72, y: 50.40), control2: CGPoint(x: 824.62, y: 62.40))
            p.addCurve(to: CGPoint(x: 856.52, y: 114.40), control1: CGPoint(x: 824.62, y: 105.50), control2: CGPoint(x: 836.92, y: 117.20))
            p.closeSubpath()
            p.move(to: CGPoint(x: 448.72, y: 76.70))
            p.addCurve(to: CGPoint(x: 445.32, y: 60.50), control1: CGPoint(x: 450.42, y: 75.30), control2: CGPoint(x: 448.42, y: 65.40))
            p.addCurve(to: CGPoint(x: 400.72, y: 62.00), control1: CGPoint(x: 436.02, y: 45.60), control2: CGPoint(x: 410.12, y: 46.40))
            p.addCurve(to: CGPoint(x: 396.72, y: 76.50), control1: CGPoint(x: 398.12, y: 66.40), control2: CGPoint(x: 395.72, y: 75.00))
            p.addCurve(to: CGPoint(x: 448.72, y: 76.70), control1: CGPoint(x: 397.32, y: 77.40), control2: CGPoint(x: 447.62, y: 77.50))
            p.closeSubpath()
            p.move(to: CGPoint(x: 973.42, y: 76.60))
            p.addCurve(to: CGPoint(x: 971.52, y: 63.80), control1: CGPoint(x: 974.32, y: 75.50), control2: CGPoint(x: 973.22, y: 67.80))
            p.addCurve(to: CGPoint(x: 926.12, y: 61.00), control1: CGPoint(x: 964.52, y: 46.70), control2: CGPoint(x: 936.52, y: 45.00))
            p.addCurve(to: CGPoint(x: 921.32, y: 76.70), control1: CGPoint(x: 923.02, y: 65.90), control2: CGPoint(x: 920.02, y: 75.60))
            p.addCurve(to: CGPoint(x: 973.42, y: 76.60), control1: CGPoint(x: 922.22, y: 77.50), control2: CGPoint(x: 972.82, y: 77.40))
            p.closeSubpath()
        default: break
        }
        let size: CGSize = index < 8 ? CGSize(width: 139, height: 134) : index < 12 ? CGSize(width: 643, height: 622) : CGSize(width: 994, height: 169)
        return p.applying(CGAffineTransform(scaleX: rect.width / size.width, y: rect.height / size.height))
    }
}
private enum ExperimentalMotionData {
    typealias Frames = [(Double, Double)]
    static let conversationDraw: [Frames] = [
        [(0.0000000, 127.46619), (0.1898734, 127.46619), (0.2025316, 127.45914), (0.2151899, 125.98817), (0.2278481, 122.17498), (0.2405063, 116.33742), (0.2531646, 108.79333), (0.2658228, 99.86058), (0.2784810, 89.85700), (0.2911392, 79.10045), (0.3037975, 67.90878), (0.3164557, 56.59984), (0.3291139, 45.49147), (0.3417721, 34.90154), (0.3544304, 25.14788), (0.3670886, 16.54836), (0.3797468, 9.42081), (0.3924051, 4.08309), (0.4050633, 0.85305), (0.4177215, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, 127.69399), (0.1898734, 127.69399), (0.2025316, 127.68693), (0.2151899, 126.21333), (0.2278481, 122.39332), (0.2405063, 116.54533), (0.2531646, 108.98776), (0.2658228, 100.03904), (0.2784810, 90.01759), (0.2911392, 79.24181), (0.3037975, 68.03014), (0.3164557, 56.70099), (0.3291139, 45.57277), (0.3417721, 34.96391), (0.3544304, 25.19282), (0.3670886, 16.57793), (0.3797468, 9.43764), (0.3924051, 4.09039), (0.4050633, 0.85458), (0.4177215, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, 75.80157), (0.0253165, 75.80157), (0.0379747, 75.39137), (0.0506329, 73.08736), (0.0632911, 69.03437), (0.0759494, 63.55177), (0.0886076, 56.95887), (0.1012658, 49.57504), (0.1139240, 41.71959), (0.1265823, 33.71188), (0.1392405, 25.87125), (0.1518987, 18.51702), (0.1645570, 11.96855), (0.1772152, 6.54518), (0.1898734, 2.56624), (0.2025316, 0.35107), (0.2151899, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, 75.60729), (0.0253165, 75.60729), (0.0379747, 75.19815), (0.0506329, 72.90004), (0.0632911, 68.85744), (0.0759494, 63.38889), (0.0886076, 56.81289), (0.1012658, 49.44798), (0.1139240, 41.61267), (0.1265823, 33.62548), (0.1392405, 25.80494), (0.1518987, 18.46957), (0.1645570, 11.93788), (0.1772152, 6.52841), (0.1898734, 2.55966), (0.2025316, 0.35017), (0.2151899, 0.00000), (1.0000000, 0.00000)],
    ]
    static let conversationPush: [Frames] = [
        [(0.0000000, 0.00000), (0.4050633, 0.00000), (0.4177215, 0.05022), (0.4303798, 0.40026), (0.4430380, 0.99033), (0.4556962, 1.70906), (0.4683544, 2.44508), (0.4810127, 3.08701), (0.4936709, 3.52350), (0.5063291, 3.64743), (0.5189873, 3.54733), (0.5316456, 3.32118), (0.5443038, 2.99574), (0.5569620, 2.59776), (0.5696202, 2.15399), (0.5822785, 1.69118), (0.5949367, 1.23609), (0.6075949, 0.81545), (0.6202532, 0.45604), (0.6329114, 0.18458), (0.6455696, 0.02785), (0.6582278, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, -0.00000), (0.4050633, -0.00000), (0.4177215, -0.05022), (0.4303798, -0.40026), (0.4430380, -0.99033), (0.4556962, -1.70906), (0.4683544, -2.44508), (0.4810127, -3.08701), (0.4936709, -3.52350), (0.5063291, -3.64743), (0.5189873, -3.54733), (0.5316456, -3.32118), (0.5443038, -2.99574), (0.5569620, -2.59776), (0.5696202, -2.15399), (0.5822785, -1.69118), (0.5949367, -1.23609), (0.6075949, -0.81545), (0.6202532, -0.45604), (0.6329114, -0.18458), (0.6455696, -0.02785), (0.6582278, -0.00000), (1.0000000, -0.00000)],
        [(0.0000000, 0.00000), (0.4050633, 0.00000), (0.4177215, 0.09769), (0.4303798, 0.77860), (0.4430380, 1.92640), (0.4556962, 3.32447), (0.4683544, 4.75618), (0.4810127, 6.00488), (0.4936709, 6.85394), (0.5063291, 7.09500), (0.5189873, 6.90028), (0.5316456, 6.46038), (0.5443038, 5.82733), (0.5569620, 5.05318), (0.5696202, 4.18995), (0.5822785, 3.28970), (0.5949367, 2.40444), (0.6075949, 1.58622), (0.6202532, 0.88708), (0.6329114, 0.35905), (0.6455696, 0.05417), (0.6582278, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, -0.00000), (0.4050633, -0.00000), (0.4177215, -0.09769), (0.4303798, -0.77860), (0.4430380, -1.92640), (0.4556962, -3.32447), (0.4683544, -4.75618), (0.4810127, -6.00488), (0.4936709, -6.85394), (0.5063291, -7.09500), (0.5189873, -6.90028), (0.5316456, -6.46038), (0.5443038, -5.82733), (0.5569620, -5.05318), (0.5696202, -4.18995), (0.5822785, -3.28970), (0.5949367, -2.40444), (0.6075949, -1.58622), (0.6202532, -0.88708), (0.6329114, -0.35905), (0.6455696, -0.05417), (0.6582278, -0.00000), (1.0000000, -0.00000)],
    ]
    static let launchDraw: [Frames] = [
        [(0.0000000, 127.46619), (0.2424242, 127.46619), (0.2575758, 126.24008), (0.2727273, 122.66839), (0.2878788, 117.06304), (0.3030303, 109.73643), (0.3181818, 101.00096), (0.3333333, 91.16904), (0.3484848, 80.55307), (0.3636364, 69.46546), (0.3787879, 58.21861), (0.3939394, 47.12493), (0.4090909, 36.49683), (0.4242424, 26.64671), (0.4393939, 17.88698), (0.4545455, 10.53003), (0.4696970, 4.88828), (0.4848485, 1.27414), (0.5000000, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, 127.69399), (0.2424242, 127.69399), (0.2575758, 126.46568), (0.2727273, 122.88762), (0.2878788, 117.27225), (0.3030303, 109.93254), (0.3181818, 101.18146), (0.3333333, 91.33197), (0.3484848, 80.69703), (0.3636364, 69.58960), (0.3787879, 58.32265), (0.3939394, 47.20915), (0.4090909, 36.56206), (0.4242424, 26.69433), (0.4393939, 17.91894), (0.4545455, 10.54885), (0.4696970, 4.89702), (0.4848485, 1.27642), (0.5000000, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, 75.80157), (0.0303030, 75.80157), (0.0454545, 75.41386), (0.0606061, 73.16113), (0.0757576, 69.17222), (0.0909091, 63.76098), (0.1060606, 57.24131), (0.1212121, 49.92705), (0.1363636, 42.13208), (0.1515151, 34.17028), (0.1666667, 26.35551), (0.1818182, 19.00164), (0.1969697, 12.42254), (0.2121212, 6.93208), (0.2272727, 2.84413), (0.2424242, 0.47255), (0.2575758, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, 75.60729), (0.0303030, 75.60729), (0.0454545, 75.22058), (0.0606061, 72.97363), (0.0757576, 68.99493), (0.0909091, 63.59757), (0.1060606, 57.09460), (0.1212121, 49.79909), (0.1363636, 42.02410), (0.1515151, 34.08271), (0.1666667, 26.28796), (0.1818182, 18.95294), (0.1969697, 12.39070), (0.2121212, 6.91431), (0.2272727, 2.83684), (0.2424242, 0.47134), (0.2575758, 0.00000), (1.0000000, 0.00000)],
    ]
    static let launchPush: [Frames] = [
        [(0.0000000, 0.00000), (0.4848485, 0.00000), (0.5000000, 0.02010), (0.5151515, 0.30957), (0.5303030, 0.85782), (0.5454545, 1.55538), (0.5606061, 2.29279), (0.5757576, 2.96059), (0.5909091, 3.44933), (0.6060606, 3.64953), (0.6212121, 3.58323), (0.6363636, 3.38583), (0.6515152, 3.08389), (0.6666667, 2.70370), (0.6818182, 2.27157), (0.6969697, 1.81379), (0.7121212, 1.35664), (0.7272727, 0.92643), (0.7424242, 0.54944), (0.7575758, 0.25196), (0.7727273, 0.06030), (0.7878788, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, -0.00000), (0.4848485, -0.00000), (0.5000000, -0.02010), (0.5151515, -0.30957), (0.5303030, -0.85782), (0.5454545, -1.55538), (0.5606061, -2.29279), (0.5757576, -2.96059), (0.5909091, -3.44933), (0.6060606, -3.64953), (0.6212121, -3.58323), (0.6363636, -3.38583), (0.6515152, -3.08389), (0.6666667, -2.70370), (0.6818182, -2.27157), (0.6969697, -1.81379), (0.7121212, -1.35664), (0.7272727, -0.92643), (0.7424242, -0.54944), (0.7575758, -0.25196), (0.7727273, -0.06030), (0.7878788, -0.00000), (1.0000000, -0.00000)],
        [(0.0000000, 0.00000), (0.4848485, 0.00000), (0.5000000, 0.03910), (0.5151515, 0.60218), (0.5303030, 1.66863), (0.5454545, 3.02553), (0.5606061, 4.45995), (0.5757576, 5.75896), (0.5909091, 6.70965), (0.6060606, 7.09908), (0.6212121, 6.97013), (0.6363636, 6.58613), (0.6515152, 5.99879), (0.6666667, 5.25926), (0.6818182, 4.41868), (0.6969697, 3.52819), (0.7121212, 2.63895), (0.7272727, 1.80209), (0.7424242, 1.06877), (0.7575758, 0.49012), (0.7727273, 0.11730), (0.7878788, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, -0.00000), (0.4848485, -0.00000), (0.5000000, -0.03910), (0.5151515, -0.60218), (0.5303030, -1.66863), (0.5454545, -3.02553), (0.5606061, -4.45995), (0.5757576, -5.75896), (0.5909091, -6.70965), (0.6060606, -7.09908), (0.6212121, -6.97013), (0.6363636, -6.58613), (0.6515152, -5.99879), (0.6666667, -5.25926), (0.6818182, -4.41868), (0.6969697, -3.52819), (0.7121212, -2.63895), (0.7272727, -1.80209), (0.7424242, -1.06877), (0.7575758, -0.49012), (0.7727273, -0.11730), (0.7878788, -0.00000), (1.0000000, -0.00000)],
    ]
    static let conversationFade: Frames = [(0.0000000, 1.00000), (0.8101266, 1.00000), (0.8227848, 0.98357), (0.8354430, 0.90336), (0.8481013, 0.77322), (0.8607595, 0.61202), (0.8734177, 0.43861), (0.8860760, 0.27185), (0.8987342, 0.13061), (0.9113924, 0.03374), (0.9240506, 0.00000), (1.0000000, 0.00000)]
    static let phaseX: [Frames] = [
        [(0.0000000, 0.00000), (0.1000000, 0.00000), (0.1142860, 0.37000), (0.1285710, 1.58100), (0.1428570, 3.65000), (0.1571430, 6.37300), (0.1714290, 9.35000), (0.1857140, 12.07300), (0.2000000, 14.05700), (0.2142860, 14.97500), (0.2285710, 14.73700), (0.2428570, 13.50000), (0.2571430, 11.60200), (0.2714290, 9.44600), (0.2857140, 7.37800), (0.3000000, 5.59900), (0.3142860, 4.15000), (0.3285710, 2.95600), (0.3428570, 1.91500), (0.3571430, 0.99700), (0.3714290, 0.29100), (0.4000000, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, 0.00000), (0.1571430, 0.00000), (0.1714290, 0.28000), (0.1857140, 1.38100), (0.2000000, 3.34900), (0.2142860, 6.00900), (0.2285710, 8.98100), (0.2428570, 11.76400), (0.2571430, 13.86300), (0.2714290, 14.92500), (0.2857140, 14.82700), (0.3000000, 13.69900), (0.3142860, 11.86200), (0.3285710, 9.71700), (0.3428570, 7.62300), (0.3571430, 5.80300), (0.3714290, 4.31500), (0.3857140, 3.09500), (0.4000000, 2.03900), (0.4142860, 1.10400), (0.4285710, 0.36200), (0.4428570, 0.00500), (0.4571430, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, 0.00000), (0.2142860, 0.00000), (0.2285710, 0.20300), (0.2428570, 1.19500), (0.2571430, 3.05900), (0.2714290, 5.65000), (0.2857140, 8.60900), (0.3000000, 11.44400), (0.3142860, 13.65200), (0.3285710, 14.85500), (0.3428570, 14.90000), (0.3571430, 13.88700), (0.3714290, 12.11600), (0.3857140, 9.98900), (0.4000000, 7.87300), (0.4142860, 6.01200), (0.4285710, 4.48400), (0.4428570, 3.23600), (0.4571430, 2.16500), (0.4714290, 1.21300), (0.4857140, 0.43800), (0.5000000, 0.02000), (0.5142860, 0.00000), (1.0000000, 0.00000)],
        [(0.0000000, 0.00000), (0.2714290, 0.00000), (0.2857140, 0.13900), (0.3000000, 1.02300), (0.3142860, 2.78100), (0.3285710, 5.29700), (0.3428570, 8.23500), (0.3571430, 11.11400), (0.3714290, 13.42500), (0.3857140, 14.76800), (0.4000000, 14.95700), (0.4142860, 14.06200), (0.4285710, 12.36600), (0.4428570, 10.26100), (0.4571430, 8.12700), (0.4714290, 6.22600), (0.4857140, 4.65800), (0.5000000, 3.38100), (0.5142860, 2.29200), (0.5285710, 1.32400), (0.5428570, 0.52000), (0.5571430, 0.04500), (0.5714290, 0.00000), (1.0000000, 0.00000)],
    ]
    static let phaseSx: [Frames] = [
        [(0.0000000, 1.00000), (0.1000000, 1.00000), (0.1142860, 1.00196), (0.1285710, 1.00764), (0.1428570, 1.01649), (0.1571430, 1.02764), (0.1714290, 1.04000), (0.1857140, 1.05236), (0.2000000, 1.06351), (0.2142860, 1.07236), (0.2285710, 1.07804), (0.2428570, 1.08000), (0.2571430, 1.07804), (0.2714290, 1.07236), (0.2857140, 1.06351), (0.3000000, 1.05236), (0.3142860, 1.04000), (0.3285710, 1.02764), (0.3428570, 1.01649), (0.3571430, 1.00764), (0.3714290, 1.00196), (0.4000000, 1.00000), (1.0000000, 1.00000)],
        [(0.0000000, 1.00000), (0.1571430, 1.00000), (0.1714290, 1.00084), (0.1857140, 1.00379), (0.2000000, 1.00857), (0.2142860, 1.01471), (0.2285710, 1.02162), (0.2428570, 1.02861), (0.2571430, 1.03500), (0.2714290, 1.04017), (0.2857140, 1.04361), (0.3000000, 1.04498), (0.3142860, 1.04416), (0.3285710, 1.04121), (0.3428570, 1.03643), (0.3571430, 1.03029), (0.3714290, 1.02338), (0.3857140, 1.01639), (0.4000000, 1.01000), (0.4142860, 1.00483), (0.4285710, 1.00139), (0.4428570, 1.00002), (0.4571430, 1.00000), (1.0000000, 1.00000)],
        [(0.0000000, 1.00000), (0.2142860, 1.00000), (0.2285710, 1.00062), (0.2428570, 1.00332), (0.2571430, 1.00789), (0.2714290, 1.01389), (0.2857140, 1.02073), (0.3000000, 1.02775), (0.3142860, 1.03426), (0.3285710, 1.03961), (0.3428570, 1.04329), (0.3571430, 1.04493), (0.3714290, 1.04438), (0.3857140, 1.04168), (0.4000000, 1.03711), (0.4142860, 1.03111), (0.4285710, 1.02427), (0.4428570, 1.01725), (0.4571430, 1.01074), (0.4714290, 1.00539), (0.4857140, 1.00171), (0.5000000, 1.00007), (0.5142860, 1.00000), (1.0000000, 1.00000)],
        [(0.0000000, 1.00000), (0.2714290, 1.00000), (0.2857140, 1.00077), (0.3000000, 1.00510), (0.3142860, 1.01285), (0.3285710, 1.02325), (0.3428570, 1.03530), (0.3571430, 1.04780), (0.3714290, 1.05954), (0.3857140, 1.06937), (0.4000000, 1.07633), (0.4142860, 1.07972), (0.4285710, 1.07923), (0.4428570, 1.07490), (0.4571430, 1.06715), (0.4714290, 1.05675), (0.4857140, 1.04470), (0.5000000, 1.03220), (0.5142860, 1.02046), (0.5285710, 1.01063), (0.5428570, 1.00367), (0.5571430, 1.00028), (0.5714290, 1.00000), (1.0000000, 1.00000)],
    ]
    static let phaseSy: [Frames] = [
        [(0.0000000, 1.00000), (0.1000000, 1.00000), (0.1142860, 0.99723), (0.1285710, 0.98921), (0.1428570, 0.97671), (0.1571430, 0.96096), (0.1714290, 0.94350), (0.1857140, 0.92604), (0.2000000, 0.91029), (0.2142860, 0.89779), (0.2285710, 0.88977), (0.2428570, 0.88700), (0.2571430, 0.88977), (0.2714290, 0.89779), (0.2857140, 0.91029), (0.3000000, 0.92604), (0.3142860, 0.94350), (0.3285710, 0.96096), (0.3428570, 0.97671), (0.3571430, 0.98921), (0.3714290, 0.99723), (0.4000000, 1.00000), (1.0000000, 1.00000)],
        [(0.0000000, 1.00000), (0.1571430, 1.00000), (0.1714290, 0.99844), (0.1857140, 0.99301), (0.2000000, 0.98419), (0.2142860, 0.97286), (0.2285710, 0.96013), (0.2428570, 0.94724), (0.2571430, 0.93544), (0.2714290, 0.92591), (0.2857140, 0.91957), (0.3000000, 0.91703), (0.3142860, 0.91856), (0.3285710, 0.92399), (0.3428570, 0.93281), (0.3571430, 0.94414), (0.3714290, 0.95687), (0.3857140, 0.96976), (0.4000000, 0.98156), (0.4142860, 0.99109), (0.4285710, 0.99743), (0.4428570, 0.99997), (0.4571430, 1.00000), (1.0000000, 1.00000)],
        [(0.0000000, 1.00000), (0.2142860, 1.00000), (0.2285710, 0.99885), (0.2428570, 0.99388), (0.2571430, 0.98545), (0.2714290, 0.97438), (0.2857140, 0.96176), (0.3000000, 0.94881), (0.3142860, 0.93682), (0.3285710, 0.92694), (0.3428570, 0.92016), (0.3571430, 0.91713), (0.3714290, 0.91815), (0.3857140, 0.92312), (0.4000000, 0.93155), (0.4142860, 0.94262), (0.4285710, 0.95524), (0.4428570, 0.96819), (0.4571430, 0.98018), (0.4714290, 0.99006), (0.4857140, 0.99684), (0.5000000, 0.99987), (0.5142860, 1.00000), (1.0000000, 1.00000)],
        [(0.0000000, 1.00000), (0.2714290, 1.00000), (0.2857140, 0.99891), (0.3000000, 0.99280), (0.3142860, 0.98185), (0.3285710, 0.96715), (0.3428570, 0.95014), (0.3571430, 0.93248), (0.3714290, 0.91589), (0.3857140, 0.90201), (0.4000000, 0.89219), (0.4142860, 0.88739), (0.4285710, 0.88809), (0.4428570, 0.89420), (0.4571430, 0.90515), (0.4714290, 0.91985), (0.4857140, 0.93686), (0.5000000, 0.95452), (0.5142860, 0.97111), (0.5285710, 0.98499), (0.5428570, 0.99481), (0.5571430, 0.99961), (0.5714290, 1.00000), (1.0000000, 1.00000)],
    ]
    static let phaseOpacity: [Frames] = [
        [(0.0000000, 1.00000), (0.1000000, 1.00000), (0.1142860, 0.99719), (0.1285710, 0.98902), (0.1428570, 0.97630), (0.1571430, 0.96027), (0.1714290, 0.94250), (0.1857140, 0.92473), (0.2000000, 0.90870), (0.2142860, 0.89598), (0.2285710, 0.88781), (0.2428570, 0.88500), (0.2571430, 0.88781), (0.2714290, 0.89598), (0.2857140, 0.90870), (0.3000000, 0.92473), (0.3142860, 0.94250), (0.3285710, 0.96027), (0.3428570, 0.97630), (0.3571430, 0.98902), (0.3714290, 0.99719), (0.4000000, 1.00000), (1.0000000, 1.00000)],
        [(0.0000000, 1.00000), (0.1571430, 1.00000), (0.1714290, 0.99784), (0.1857140, 0.99031), (0.2000000, 0.97810), (0.2142860, 0.96240), (0.2285710, 0.94476), (0.2428570, 0.92689), (0.2571430, 0.91055), (0.2714290, 0.89734), (0.2857140, 0.88855), (0.3000000, 0.88504), (0.3142860, 0.88716), (0.3285710, 0.89469), (0.3428570, 0.90690), (0.3571430, 0.92260), (0.3714290, 0.94024), (0.3857140, 0.95811), (0.4000000, 0.97445), (0.4142860, 0.98766), (0.4285710, 0.99645), (0.4428570, 0.99996), (0.4571430, 1.00000), (1.0000000, 1.00000)],
        [(0.0000000, 1.00000), (0.2142860, 1.00000), (0.2285710, 0.99841), (0.2428570, 0.99153), (0.2571430, 0.97984), (0.2714290, 0.96450), (0.2857140, 0.94701), (0.3000000, 0.92908), (0.3142860, 0.91246), (0.3285710, 0.89878), (0.3428570, 0.88938), (0.3571430, 0.88518), (0.3714290, 0.88659), (0.3857140, 0.89347), (0.4000000, 0.90516), (0.4142860, 0.92050), (0.4285710, 0.93799), (0.4428570, 0.95592), (0.4571430, 0.97254), (0.4714290, 0.98622), (0.4857140, 0.99562), (0.5000000, 0.99982), (0.5142860, 1.00000), (1.0000000, 1.00000)],
        [(0.0000000, 1.00000), (0.2714290, 1.00000), (0.2857140, 0.99890), (0.3000000, 0.99267), (0.3142860, 0.98153), (0.3285710, 0.96657), (0.3428570, 0.94926), (0.3571430, 0.93128), (0.3714290, 0.91440), (0.3857140, 0.90028), (0.4000000, 0.89028), (0.4142860, 0.88540), (0.4285710, 0.88610), (0.4428570, 0.89233), (0.4571430, 0.90347), (0.4714290, 0.91843), (0.4857140, 0.93574), (0.5000000, 0.95372), (0.5142860, 0.97060), (0.5285710, 0.98472), (0.5428570, 0.99472), (0.5571430, 0.99960), (0.5714290, 1.00000), (1.0000000, 1.00000)],
    ]
    static let launchWordOpacity: Frames = [(0.0000000, 0.00000), (0.6515152, 0.00000), (0.6666667, 0.02451), (0.6818182, 0.12204), (0.6969697, 0.27228), (0.7121212, 0.45188), (0.7272727, 0.63750), (0.7424242, 0.80576), (0.7575758, 0.93333), (0.7727273, 0.99686), (0.7878788, 1.00000), (1.0000000, 1.00000)]
    static let launchWordOffset: Frames = [(0.0000000, 433.55600), (0.6060606, 433.55600), (0.6212121, 431.46187), (0.6363636, 425.00475), (0.6515152, 414.58569), (0.6666667, 400.61135), (0.6818182, 383.48839), (0.6969697, 363.62345), (0.7121212, 341.42320), (0.7272727, 317.29429), (0.7424242, 291.64338), (0.7575758, 264.87712), (0.7727273, 237.40218), (0.7878788, 209.62521), (0.8030303, 181.95286), (0.8181818, 154.79180), (0.8333333, 128.54867), (0.8484848, 103.63014), (0.8636364, 80.44285), (0.8787879, 59.39348), (0.8939394, 40.88867), (0.9090909, 25.33508), (0.9242424, 13.13937), (0.9393939, 4.70819), (0.9545454, 0.44820), (0.9696970, 0.00000), (1.0000000, 0.00000)]
    static let launchWindow: Frames = [(0.0000000, 0.00000), (0.6515152, 0.00000), (0.6666667, 0.06682), (0.6818182, 6.94311), (0.6969697, 24.30883), (0.7121212, 51.01706), (0.7272727, 85.92085), (0.7424242, 127.87327), (0.7575758, 175.72739), (0.7727273, 228.33628), (0.7878788, 284.55299), (0.8030303, 343.23060), (0.8181818, 403.22218), (0.8333333, 463.38079), (0.8484848, 522.55949), (0.8636364, 579.61135), (0.8787879, 633.38944), (0.8939394, 682.74682), (0.9090909, 726.53657), (0.9242424, 763.61174), (0.9393939, 792.82540), (0.9545454, 813.03062), (0.9696970, 823.08046), (0.9848485, 824.00000), (1.0000000, 824.00000)]
    static let launchPositionX: Frames = [(0.0000000, 388.50000), (0.6060606, 388.50000), (0.6212121, 386.62349), (0.6363636, 380.83741), (0.6515152, 371.50113), (0.6666667, 358.97903), (0.6818182, 343.63551), (0.6969697, 325.83498), (0.7121212, 305.94182), (0.7272727, 284.32044), (0.7424242, 261.33522), (0.7575758, 237.35057), (0.7727273, 212.73088), (0.7878788, 187.84054), (0.8030303, 163.04396), (0.8181818, 138.70553), (0.8333333, 115.18964), (0.8484848, 92.86069), (0.8636364, 72.08307), (0.8787879, 53.22119), (0.8939394, 36.63944), (0.9090909, 22.70221), (0.9242424, 11.77390), (0.9393939, 4.21891), (0.9545454, 0.40163), (0.9696970, 0.00000), (1.0000000, 0.00000)]
    static let launchPositionY: Frames = [(0.0000000, -37.90000), (0.6060606, -37.90000), (0.6212121, -37.71694), (0.6363636, -37.15248), (0.6515152, -36.24168), (0.6666667, -35.02009), (0.6818182, -33.52326), (0.6969697, -31.78673), (0.7121212, -29.84606), (0.7272727, -27.73679), (0.7424242, -25.49448), (0.7575758, -23.15466), (0.7727273, -20.75290), (0.7878788, -18.32473), (0.8030303, -15.90570), (0.8181818, -13.53138), (0.8333333, -11.23729), (0.8484848, -9.05900), (0.8636364, -7.03204), (0.8787879, -5.19198), (0.8939394, -3.57435), (0.9090909, -2.21471), (0.9242424, -1.14860), (0.9393939, -0.41157), (0.9545454, -0.03918), (0.9696970, -0.00000), (1.0000000, -0.00000)]
    static let launchScale: Frames = [(0.0000000, 1.56000), (0.6060606, 1.56000), (0.6212121, 1.55730), (0.6363636, 1.54895), (0.6515152, 1.53550), (0.6666667, 1.51745), (0.6818182, 1.49533), (0.6969697, 1.46967), (0.7121212, 1.44100), (0.7272727, 1.40983), (0.7424242, 1.37670), (0.7575758, 1.34213), (0.7727273, 1.30664), (0.7878788, 1.27076), (0.8030303, 1.23502), (0.8181818, 1.19994), (0.8333333, 1.16604), (0.8484848, 1.13385), (0.8636364, 1.10390), (0.8787879, 1.07672), (0.8939394, 1.05281), (0.9090909, 1.03272), (0.9242424, 1.01697), (0.9393939, 1.00608), (0.9545454, 1.00058), (0.9696970, 1.00000), (1.0000000, 1.00000)]
    static func sample(_ frames: Frames, _ t: Double) -> CGFloat {
        guard let first = frames.first else { return 0 }
        if t <= first.0 { return CGFloat(first.1) }
        for i in 1..<frames.count where t <= frames[i].0 {
            let a = frames[i - 1], b = frames[i]
            return CGFloat(a.1 + (b.1 - a.1) * (t - a.0) / max(0.000001, b.0 - a.0))
        }
        return CGFloat(frames.last?.1 ?? first.1)
    }
}

/// Native animation sampled from the approved SVGs. The artwork is filled from the
/// supplied paths and its reveal uses their supplied centerline masks.
struct ExperimentalMotionView: View {
    enum Kind: Equatable { case launch, conversation, phase }
    let kind: Kind
    let label: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var epoch = Date.now
    @State private var pulse = false

    var body: some View {
        Group {
            if reduceMotion {
                content(at: 1)
            } else {
                TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { timeline in
                    let elapsed = max(0, timeline.date.timeIntervalSince(epoch))
                    let duration: Double = kind == .launch ? 2.06 : kind == .conversation ? 2.48 : 2.8
                    let progress = kind == .launch ? min(1, elapsed / duration) : (elapsed / duration).truncatingRemainder(dividingBy: 1)
                    content(at: progress)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
    }

    @ViewBuilder private func content(at progress: Double) -> some View {
        switch kind {
        case .launch:
            let width: CGFloat = 248
            let unit = width / 994
            ZStack(alignment: .topLeading) {
                mark(at: progress, width: 139 * unit, launch: true)
                    .scaleEffect(ExperimentalMotionData.sample(ExperimentalMotionData.launchScale, progress), anchor: .topLeading)
                    .offset(x: ExperimentalMotionData.sample(ExperimentalMotionData.launchPositionX, progress) * unit,
                            y: ExperimentalMotionData.sample(ExperimentalMotionData.launchPositionY, progress) * unit)
                ExperimentalAssetPath(index: 12)
                    .fill(Color(red: 0xEF / 255, green: 0xEB / 255, blue: 0xDF / 255), style: FillStyle(eoFill: true))
                    .frame(width: width, height: 169 * unit)
                    .offset(x: ExperimentalMotionData.sample(ExperimentalMotionData.launchWordOffset, progress) * unit)
                    .opacity(Double(ExperimentalMotionData.sample(ExperimentalMotionData.launchWordOpacity, progress)))
                    .mask(alignment: .leading) {
                        Rectangle().frame(width: (191 + ExperimentalMotionData.sample(ExperimentalMotionData.launchWindow, progress)) * unit)
                    }
            }
            .frame(width: width, height: 169 * unit)
        case .conversation:
            mark(at: progress, width: 38, launch: false)
                .opacity(reduceMotion ? 1 : Double(ExperimentalMotionData.sample(ExperimentalMotionData.conversationFade, progress)))
                .frame(width: 38, height: 37)
        case .phase:
            // The waiting mark breathes: a calm scale + opacity pulse over the
            // per-stroke wave, so the logo feels alive while the agent works.
            phase(at: progress)
                .frame(width: 22, height: 22)
                .scaleEffect(reduceMotion ? 1 : (pulse ? 1.08 : 0.95))
                .opacity(reduceMotion ? 1 : (pulse ? 1 : 0.55))
                .onAppear {
                    guard !reduceMotion else { return }
                    withAnimation(.easeInOut(duration: 1.4).repeatForever(autoreverses: true)) {
                        pulse = true
                    }
                }
        }
    }

    private func mark(at t: Double, width: CGFloat, launch: Bool) -> some View {
        let draws = launch ? ExperimentalMotionData.launchDraw : ExperimentalMotionData.conversationDraw
        let pushes = launch ? ExperimentalMotionData.launchPush : ExperimentalMotionData.conversationPush
        let lengths: [CGFloat] = [127.46619, 127.69399, 75.80157, 75.60729]
        return ZStack {
            ForEach(0..<4, id: \.self) { i in
                let trim = reduceMotion ? 1 : max(0, min(1, 1 - ExperimentalMotionData.sample(draws[i], t) / lengths[i]))
                ExperimentalAssetPath(index: i)
                    .fill(Theme.accent, style: FillStyle(eoFill: true))
                    .mask {
                        ExperimentalAssetPath(index: i + 4)
                            .trim(from: 0, to: trim)
                            .stroke(.white, style: StrokeStyle(lineWidth: 19 * width / 139, lineCap: .round))
                    }
                    .offset(x: (reduceMotion ? 0 : ExperimentalMotionData.sample(pushes[i], t)) * width / 139)
            }
        }
        .frame(width: width, height: width * 134 / 139)
    }

    private func phase(at t: Double) -> some View {
        let origins: [CGFloat] = [67.0 / 643.0, 219.0 / 643.0, 421.0 / 643.0, 577.0 / 643.0]
        return ZStack {
            ForEach(0..<4, id: \.self) { i in
                ExperimentalAssetPath(index: i + 8)
                    .fill(Theme.accent, style: FillStyle(eoFill: true))
                    .scaleEffect(x: reduceMotion ? 1 : ExperimentalMotionData.sample(ExperimentalMotionData.phaseSx[i], t),
                                 y: reduceMotion ? 1 : ExperimentalMotionData.sample(ExperimentalMotionData.phaseSy[i], t),
                                 anchor: UnitPoint(x: origins[i], y: 0.5))
                    .offset(x: (reduceMotion ? 0 : ExperimentalMotionData.sample(ExperimentalMotionData.phaseX[i], t)) * 22 / 643)
                    .opacity(reduceMotion ? 1 : Double(ExperimentalMotionData.sample(ExperimentalMotionData.phaseOpacity[i], t)))
            }
        }
    }
}

struct DelayedExperimentalConversationLoading: View {
    @State private var show = false
    var body: some View {
        Group {
            if show {
                HStack(spacing: 10) {
                    ExperimentalMotionView(kind: .conversation, label: "Opening conversation")
                    Text("Opening conversation…").font(.system(.footnote, design: .monospaced))
                }
                .foregroundStyle(Theme.textDim)
            }
        }
        .task {
            do { try await Task.sleep(for: .milliseconds(180)); show = true } catch { }
        }
    }
}
