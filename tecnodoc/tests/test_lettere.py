import sys; sys.path.insert(0,"tools")
from lettere import lettere
for n,e in {1:"uno",21:"ventuno",28:"ventotto",100:"cento",101:"centouno",118:"centodiciotto",1000:"mille",
  2000:"duemila",70000:"settantamila",85000:"ottantacinquemila",90000:"novantamila",123456:"centoventitremilaquattrocentocinquantasei",
  1000000:"unmilione",2500000:"duemilionicinquecentomila"}.items():
    assert lettere(n)==e,(n,lettere(n),e)
print("lettere ok")
