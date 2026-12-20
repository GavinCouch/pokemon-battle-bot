//! Score the next hidden species without feeding later reveals to the sampler.
use battle_engine::composition::Roster;
use pikapro::data::gen9::DEX;
use serde_json::json;

fn main() {
    let teams: Vec<[String; 6]> = serde_json::from_reader(std::io::stdin().lock()).unwrap();
    let mut stats = [[[0f64; 2]; 2]; 5];
    let mut excluded = 0;
    let mut example = None;
    let mut mass = [0.; 5];
    for team in &teams {
        let mut pool = Roster::empty();
        let ids = team
            .each_ref()
            .map(|name| DEX.species_by_name(name).expect(name));
        for slot in 0..5 {
            pool.add(ids[slot]);
            let actual = ids[slot + 1];
            let mut before = 0.;
            for (k, filter) in [false, true].into_iter().enumerate() {
                let mut total = 0.;
                let mut squares = 0.;
                let mut correct = 0.;
                for (id, p) in pool.distribution(filter) {
                    let w = p as f64;
                    if id == actual {
                        correct = w;
                    }
                    total += w;
                    squares += w * w;
                }
                assert!(total > 0.);
                if filter {
                    mass[slot] += 1. - total / before;
                    if correct == 0. {
                        excluded += 1;
                        example.get_or_insert(&team[..=slot + 1]);
                    }
                } else {
                    before = total;
                }
                let p = correct / total;
                let row = &mut stats[slot][k];
                row[0] += -p.max(1e-12).ln();
                row[1] += 1. - 2. * p + squares / (total * total);
            }
        }
    }
    let n = teams.len() as f64;
    let rows = stats.iter().enumerate().map(|(i, metrics)| {
        let report = |j: usize| json!({"averageLogLoss":metrics[j][0] / n,"brier":metrics[j][1] / n});
        json!({"known":i+1,"excludedMass":mass[i]/n,"original":report(0),"conditioned":report(1)})
    }).collect::<Vec<_>>();
    println!(
        "{}",
        json!({"predictions":teams.len()*5,"excluded":excluded,"example":example,"byKnown":rows})
    );
}
