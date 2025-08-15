import { Entity } from "../../../../../src/decorator/entity/Entity"
import { PrimaryColumn } from "../../../../../src/decorator/columns/PrimaryColumn"
import { Column } from "../../../../../src/decorator/columns/Column"
import { ManyToMany } from "../../../../../src/decorator/relations/ManyToMany"
import { JoinTable } from "../../../../../src/decorator/relations/JoinTable"
import { Category } from "./Category"

@Entity()
export class Game {
    @PrimaryColumn()
    id: number

    @Column()
    name: string

    @ManyToMany(() => Category, (category) => category.games, {
        cascade: ["upsert"], // Use the new upsert cascade option
        eager: true,
    })
    @JoinTable()
    categories: Category[]
}
