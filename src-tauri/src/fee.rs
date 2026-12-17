use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeeBreakdown {
    pub buyer_pays: f64,
    pub seller_receives: f64,
    pub steam_fee: f64,
    pub publisher_fee: f64,
    pub total_fee: f64,
    pub effective_fee_rate: f64,
}

/// Steam official stepped fee calculation (in integer cents).
/// Steam fee = max(1, floor(received_cents * 0.05))
/// Publisher fee = max(1, floor(received_cents * publisher_rate)) when publisher_rate > 0
pub fn buyer_pays_from_received_cents(received_cents: i64, publisher_rate: f64) -> (i64, i64, i64) {
    if received_cents <= 0 {
        return (0, 0, 0);
    }
    let steam_fee = ((received_cents as f64) * 0.05).floor() as i64;
    let steam_fee = steam_fee.max(1);

    let publisher_fee = if publisher_rate > 0.0 {
        (((received_cents as f64) * publisher_rate).floor() as i64).max(1)
    } else {
        0
    };

    (received_cents + steam_fee + publisher_fee, steam_fee, publisher_fee)
}

/// Reverse-lookup seller net received cents from buyer payment cents.
/// Matches Steam Community Market exact integer rounding behavior.
pub fn seller_receives_from_buyer_cents(buyer_cents: i64, publisher_rate: f64) -> (i64, i64, i64) {
    if buyer_cents < (if publisher_rate > 0.0 { 3 } else { 2 }) {
        return (0, 0, 0);
    }
    let total_rate = 0.05 + publisher_rate;
    let mut guess = ((buyer_cents as f64) / (1.0 + total_rate)).floor() as i64;
    if guess < 1 {
        guess = 1;
    }

    // Adjust upwards if under-estimated
    while buyer_pays_from_received_cents(guess + 1, publisher_rate).0 <= buyer_cents {
        guess += 1;
    }
    // Adjust downwards if over-estimated
    while guess > 1 && buyer_pays_from_received_cents(guess, publisher_rate).0 > buyer_cents {
        guess -= 1;
    }

    let (calc_buyer, steam_fee, publisher_fee) = buyer_pays_from_received_cents(guess, publisher_rate);
    // If due to step gap buyer_cents is 1 cent above calc_buyer, Steam attributes extra cent to fee
    let extra = (buyer_cents - calc_buyer).max(0);
    (guess, steam_fee + extra, publisher_fee)
}

pub fn calculate_from_buyer_price(buyer_price: f64, publisher_rate: f64) -> FeeBreakdown {
    let buyer_cents = (buyer_price * 100.0).round() as i64;
    let (recv_cents, steam_cents, pub_cents) =
        seller_receives_from_buyer_cents(buyer_cents, publisher_rate);
    let total_fee_cents = steam_cents + pub_cents;
    let effective_rate = if buyer_cents > 0 {
        (total_fee_cents as f64) / (buyer_cents as f64)
    } else {
        0.0
    };
    FeeBreakdown {
        buyer_pays: (buyer_cents as f64) / 100.0,
        seller_receives: (recv_cents as f64) / 100.0,
        steam_fee: (steam_cents as f64) / 100.0,
        publisher_fee: (pub_cents as f64) / 100.0,
        total_fee: (total_fee_cents as f64) / 100.0,
        effective_fee_rate: effective_rate,
    }
}

pub fn calculate_from_seller_receives(target_received: f64, publisher_rate: f64) -> FeeBreakdown {
    let recv_cents = (target_received * 100.0).round() as i64;
    let (buyer_cents, steam_cents, pub_cents) =
        buyer_pays_from_received_cents(recv_cents, publisher_rate);
    let total_fee_cents = steam_cents + pub_cents;
    let effective_rate = if buyer_cents > 0 {
        (total_fee_cents as f64) / (buyer_cents as f64)
    } else {
        0.0
    };
    FeeBreakdown {
        buyer_pays: (buyer_cents as f64) / 100.0,
        seller_receives: (recv_cents as f64) / 100.0,
        steam_fee: (steam_cents as f64) / 100.0,
        publisher_fee: (pub_cents as f64) / 100.0,
        total_fee: (total_fee_cents as f64) / 100.0,
        effective_fee_rate: effective_rate,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_prices() {
        for rate in [0.0, 0.05, 0.10] {
            for net in 1..=10000 {
                let price = buyer_pays_from_received_cents(net, rate).0;
                assert_eq!(seller_receives_from_buyer_cents(price, rate).0, net);
            }
        }
    }

    #[test]
    fn test_steam_fee_100_yuan() {
        let res = calculate_from_seller_receives(100.0, 0.10);
        assert_eq!(res.buyer_pays, 115.0);
        assert_eq!(res.steam_fee, 5.0);
        assert_eq!(res.publisher_fee, 10.0);

        let rev = calculate_from_buyer_price(115.0, 0.10);
        assert_eq!(rev.seller_receives, 100.0);
    }

    #[test]
    fn test_steam_fee_small_item() {
        let res = calculate_from_seller_receives(0.01, 0.10);
        assert_eq!(res.buyer_pays, 0.03);
        let rev = calculate_from_buyer_price(0.03, 0.10);
        assert_eq!(rev.seller_receives, 0.01);
    }
}
